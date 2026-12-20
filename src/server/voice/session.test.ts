import { describe, expect, it } from "vitest";
import { LlmGateway } from "../llm/gateway.js";
import { endCall, FakeProvider, silentLogger, text } from "../testing/fake-llm.js";
import { LatencyRecorder } from "./latency.js";
import { CallSession, estimateSpeechMs, type SessionTransport } from "./session.js";

function setup(provider: FakeProvider) {
  const sent: Array<{ token: string; last: boolean }> = [];
  const ended: string[] = [];
  const transport: SessionTransport = {
    sendText: (token, last) => sent.push({ token, last }),
    end: (reason) => ended.push(reason),
  };
  const latency = new LatencyRecorder();
  const gateway = new LlmGateway({ conversation: [provider], summary: [provider], verification: [provider] }, 1000, silentLogger);
  const session = new CallSession({
    gateway,
    transport,
    persona: { clubName: "Elm Street Student Club", residentPreferredName: "Maggie" },
    greeting: "Hello Maggie.",
    channel: "phone",
    latency,
    logger: silentLogger,
    goodbyeDelayMs: () => 0,
  });
  return { session, sent, ended, latency };
}

describe("CallSession", () => {
  it("streams the reply, marks the last token and records latency", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("Glad "), text("to hear it.")] }]);
    const { session, sent, latency } = setup(provider);
    await session.handlePrompt("I'm doing fine");
    expect(sent).toEqual([
      { token: "Glad ", last: false },
      { token: "to hear it.", last: false },
      { token: "", last: true },
    ]);
    expect(latency.summary()).toEqual([expect.objectContaining({ provider: "gemini", turns: 1 })]);
    expect(session.history.slice(1).map((m) => [m.role, m.content])).toEqual([
      ["assistant", "Hello Maggie."],
      ["user", "I'm doing fine"],
      ["assistant", "Glad to hear it."],
    ]);
    expect(provider.requests[0]?.messages.at(-1)).toMatchObject({ role: "user", content: "I'm doing fine" });
  });

  it("keeps only what the resident heard after an interruption", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("It is a long story about the weather today.")] }]);
    const { session } = setup(provider);
    await session.handlePrompt("How cold is it?");
    await session.handleInterrupt("It is a long story");
    expect(session.history.at(-1)).toMatchObject({ role: "assistant", content: "It is a long story" });
  });

  it("ends the call after the goodbye when the model calls end_call", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("Goodbye, Maggie."), endCall("done")] }]);
    const { session, ended } = setup(provider);
    await session.handlePrompt("I have to go now");
    expect(session.status).toBe("closing");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ended).toEqual(["done"]);
    expect(session.status).toBe("ended");
    await session.handlePrompt("wait");
    expect(provider.requests).toHaveLength(1);
  });

  it("apologizes instead of going silent when the model fails", async () => {
    const provider = new FakeProvider("gemini", [{ events: [], error: new Error("down") }]);
    const { session, sent } = setup(provider);
    await session.handlePrompt("Hello?");
    expect(sent.at(-1)).toMatchObject({ last: true });
    expect(sent.at(-1)?.token).toMatch(/say it again/);
  });

  it("estimates longer goodbyes as taking longer to speak", () => {
    expect(estimateSpeechMs("Bye.")).toBeLessThan(estimateSpeechMs("Thank you so much for the lovely chat, Maggie, talk soon."));
  });
});
