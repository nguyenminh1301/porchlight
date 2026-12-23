import { describe, expect, it } from "vitest";
import { FakeProvider, silentLogger, text } from "../testing/fake-llm.js";
import { createGateway, LlmGateway, type StreamMeta } from "./gateway.js";
import { loadConfig } from "../config.js";
import type { StreamEvent } from "./types.js";

async function collect(stream: AsyncIterable<StreamEvent>): Promise<string> {
  let out = "";
  for await (const event of stream) if (event.type === "text") out += event.text;
  return out;
}

function gatewayWith(providers: FakeProvider[], budgetMs = 50): LlmGateway {
  return new LlmGateway({ conversation: providers, summary: providers, verification: providers }, budgetMs, silentLogger);
}

describe("LlmGateway", () => {
  it("streams from the first provider and reports it", async () => {
    let meta: StreamMeta | undefined;
    const gateway = gatewayWith([new FakeProvider("primary", [{ events: [text("Hi "), text("there")] }])]);
    expect(await collect(gateway.stream("conversation", { messages: [] }, (m) => (meta = m)))).toBe("Hi there");
    expect(meta).toMatchObject({ provider: "primary", fellBack: false });
  });

  it("falls back when the first provider fails before any token", async () => {
    let meta: StreamMeta | undefined;
    const gateway = gatewayWith([
      new FakeProvider("primary", [{ events: [], error: new Error("boom") }]),
      new FakeProvider("backup", [{ events: [text("Backup here")] }]),
    ]);
    expect(await collect(gateway.stream("conversation", { messages: [] }, (m) => (meta = m)))).toBe("Backup here");
    expect(meta).toMatchObject({ provider: "backup", fellBack: true });
  });

  it("falls back when the first token is over budget", async () => {
    const slow = new FakeProvider("primary", [{ events: [text("too late")], delayMs: 500 }]);
    const gateway = gatewayWith([slow, new FakeProvider("backup", [{ events: [text("fast")] }])], 20);
    expect(await collect(gateway.stream("conversation", { messages: [] }))).toBe("fast");
    expect(slow.requests[0]?.signal?.aborted).toBe(true);
  });

  it("gives up on a provider that sends nothing for too long", async () => {
    const stuck = new FakeProvider("only", [{ events: [text("never")], delayMs: 500 }]);
    const gateway = new LlmGateway({ conversation: [stuck], summary: [stuck], verification: [stuck] }, 10, silentLogger, undefined, 30);
    await expect(collect(gateway.stream("conversation", { messages: [] }))).rejects.toThrow(/only sent nothing for 0.03 s/);
    expect(stuck.requests[0]?.signal?.aborted).toBe(true);
  });

  it("waits for a single provider even past the budget", async () => {
    const gateway = gatewayWith([new FakeProvider("only", [{ events: [text("slow but fine")], delayMs: 60 }])], 10);
    expect(await collect(gateway.stream("conversation", { messages: [] }))).toBe("slow but fine");
  });

  it("uses Gemini only in the dev profile and DeepSeek first in showcase", () => {
    const keys = { GEMINI_API_KEY: "g", DEEPSEEK_API_KEY: "d" };
    const dev = createGateway(loadConfig({ ...keys, LLM_PROFILE: "dev" }), silentLogger);
    expect(dev.providersFor("conversation").map((p) => p.name)).toEqual(["gemini"]);
    const showcase = createGateway(loadConfig({ ...keys, LLM_PROFILE: "showcase" }), silentLogger);
    expect(showcase.providersFor("conversation").map((p) => p.name)).toEqual(["deepseek", "gemini"]);
    expect(showcase.providersFor("summary").map((p) => p.name)).toEqual(["gemini", "deepseek"]);
  });
});
