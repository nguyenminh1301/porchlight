import { describe, expect, it } from "vitest";
import { hedgedFetch } from "./hedged-fetch.js";

const after = (ms: number, response: () => Response, signal: AbortSignal) =>
  new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => resolve(response()), ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("aborted")); }, { once: true });
  });
const good = (body: string) => () => new Response(body, { status: 200 });
const failed = (status: number) => () => new Response("{}", { status });

/** Runs one planned answer per request and remembers each request"s signal. */
function plan(answers: Array<[number, () => Response]>) {
  const signals: AbortSignal[] = [];
  const send = (signal: AbortSignal) => {
    const [ms, response] = answers[signals.length] ?? [0, failed(418)];
    signals.push(signal);
    return after(ms, response, signal);
  };
  return { send, signals };
}
const options = { hedgeAfterMs: 20, retryDelayMs: 1 };

describe("hedgedFetch", () => {
  it("sends one request when the answer is quick", async () => {
    const { send, signals } = plan([[1, good("first")]]);
    expect(await (await hedgedFetch(send, options)).text()).toBe("first");
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(signals).toHaveLength(1);
  });

  it("takes the second answer when the first request stalls, and cancels the first", async () => {
    const { send, signals } = plan([[5000, good("first")], [1, good("second")]]);
    expect(await (await hedgedFetch(send, options)).text()).toBe("second");
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });

  it("keeps waiting for a slow first request when the second one is refused", async () => {
    const { send, signals } = plan([[60, good("first")], [1, failed(429)]]);
    expect(await (await hedgedFetch(send, options)).text()).toBe("first");
    expect(signals).toHaveLength(2);
  });

  it("tries once more after a server error and returns the last failure", async () => {
    const recovered = plan([[1, failed(503)], [1, good("second")]]);
    expect((await hedgedFetch(recovered.send, options)).status).toBe(200);
    const broken = plan([[1, failed(503)], [1, failed(429)]]);
    expect((await hedgedFetch(broken.send, options)).status).toBe(429);
    expect(broken.signals).toHaveLength(2);
  });

  it("does not repeat a request the provider rejects as wrong", async () => {
    const { send, signals } = plan([[1, failed(400)]]);
    expect((await hedgedFetch(send, options)).status).toBe(400);
    expect(signals).toHaveLength(1);
  });

  it("stops when the caller cancels", async () => {
    const caller = new AbortController();
    const { send, signals } = plan([[5000, good("first")]]);
    const answer = hedgedFetch(send, { ...options, hedgeAfterMs: 1000, signal: caller.signal });
    caller.abort();
    await expect(answer).rejects.toThrow("aborted");
    expect(signals).toHaveLength(1);
  });
});
