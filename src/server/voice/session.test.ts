import { describe, expect, it } from "vitest";
import { LlmGateway } from "../llm/gateway.js";
import { endCall, FakeProvider, silentLogger, text } from "../testing/fake-llm.js";
import { LatencyRecorder } from "./latency.js";
import { EMERGENCY_SCRIPT, SAFETY_LINE } from "../safety/guard.js";
import { STILL_HERE_LINE } from "./session.js";
import type { StreamEvent } from "../llm/types.js";
import { CallSession, estimateSpeechMs, type SessionTransport } from "./session.js";
import { endOnlyToolbox, type SessionToolbox } from "./toolbox.js";

let toolIds = 0;
const toolCall = (name: string, args: Record<string, unknown>): StreamEvent => ({
  type: "tool_call",
  call: { id: `t${(toolIds += 1)}`, name, arguments: JSON.stringify(args) },
});

/** Stands in for the call tools: an alert and an emergency report, plus end_call. */
const emergencyToolbox: SessionToolbox = {
  definitions: endOnlyToolbox.definitions,
  async execute(name, raw) {
    if (name === "report_emergency") return { result: "Emergency script playing.", emergency: JSON.parse(raw).what as string };
    if (name === "escalate_urgent") return { result: "The coordinator has been alerted.", alerted: true };
    return endOnlyToolbox.execute(name, raw);
  },
};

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
    brief: { persona: { clubName: "Elm Street Student Club", residentPreferredName: "Maggie" } },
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

  it("closes the call on a plain goodbye even if the model only says goodbye back", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("Goodbye, Maggie.")] }]);
    const { session, sent, ended } = setup(provider);
    await session.handlePrompt("Okay, bye now");
    expect(sent.map((item) => item.token).join("")).toBe("Goodbye, Maggie.");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ended).toEqual(["done"]);
  });

  it("apologizes instead of going silent when the model fails", async () => {
    const provider = new FakeProvider("gemini", [{ events: [], error: new Error("down") }]);
    const { session, sent } = setup(provider);
    await session.handlePrompt("Hello?");
    expect(sent.at(-1)).toMatchObject({ last: true });
    expect(sent.at(-1)?.token).toMatch(/say it again/);
  });

  it("apologizes when the model sends back an empty reply", async () => {
    const provider = new FakeProvider("gemini", [{ events: [{ type: "finish", reason: "length" }] }]);
    const { session, sent } = setup(provider);
    await session.handlePrompt("Hello?");
    expect(sent.at(-1)).toMatchObject({ last: true });
    expect(sent.at(-1)?.token).toMatch(/say it again/);
  });

  it("asks for room beyond the spoken reply, since thinking uses the same limit", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("Hi.")] }]);
    const { session } = setup(provider);
    await session.handlePrompt("Hello?");
    expect(provider.requests[0]?.maxTokens).toBeGreaterThanOrEqual(1024);
  });

  it("says goodbye itself when the model ends the call without a word", async () => {
    const provider = new FakeProvider("gemini", [{ events: [endCall("done")] }]);
    const { session, sent, ended } = setup(provider);
    await session.handlePrompt("Bye");
    expect(sent.map((item) => item.token).join("")).toMatch(/goodbye/i);
    expect(sent.at(-1)).toMatchObject({ last: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ended).toEqual(["done"]);
  });

  it("estimates longer goodbyes as taking longer to speak", () => {
    expect(estimateSpeechMs("Bye.")).toBeLessThan(estimateSpeechMs("Thank you so much for the lovely chat, Maggie, talk soon."));
  });
});

describe("CallSession tools", () => {
  it("runs a tool, then speaks the follow-up reply", async () => {
    const provider = new FakeProvider("gemini", [
      { events: [{ type: "tool_call", call: { id: "t1", name: "log_checkin", arguments: '{"slot":"warmth","value":"warm"}' } }] },
      { events: [text("Good to hear it's warm.")] },
    ]);
    const executed: string[] = [];
    const sent: Array<{ token: string; last: boolean }> = [];
    const gateway = new LlmGateway({ conversation: [provider], summary: [provider], verification: [provider] }, 1000, silentLogger);
    const session = new CallSession({
      gateway,
      transport: { sendText: (token, last) => sent.push({ token, last }), end: () => {} },
      brief: { persona: { clubName: "Club", residentPreferredName: "Walt" } },
      greeting: "Hello Walt.",
      toolbox: {
        definitions: [],
        execute: async (name) => {
          executed.push(name);
          return { result: "Saved warmth." };
        },
      },
      channel: "simulator",
      latency: new LatencyRecorder(),
      logger: silentLogger,
    });
    await session.handlePrompt("It's nice and warm in here");
    expect(executed).toEqual(["log_checkin"]);
    expect(sent).toEqual([{ token: "Good to hear it's warm.", last: false }, { token: "", last: true }]);
    expect(provider.requests[1]?.messages.at(-1)).toMatchObject({ role: "tool", toolCallId: "t1", content: "Saved warmth." });
  });

  it("asks the agent to wrap up after the chat cap", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("One.")] }, { events: [text("Two.")] }]);
    const gateway = new LlmGateway({ conversation: [provider], summary: [provider], verification: [provider] }, 1000, silentLogger);
    const session = new CallSession({
      gateway,
      transport: { sendText: () => {}, end: () => {} },
      brief: { persona: { clubName: "Club", residentPreferredName: "Walt" } },
      greeting: "Hello Walt.",
      chatCapTurns: 2,
      channel: "simulator",
      latency: new LatencyRecorder(),
      logger: silentLogger,
    });
    await session.handlePrompt("first");
    expect(provider.requests[0]?.messages[0]?.content).not.toMatch(/start closing/);
    await session.handlePrompt("second");
    expect(provider.requests[1]?.messages[0]?.content).toMatch(/start closing/);
  });
});

describe("CallSession safety", () => {
  async function safeSession(script: FakeProvider, toolbox?: SessionToolbox, timing: { emergencyReminderMs?: number; emergencyMaxMs?: number } = {}) {
    const { EmergencyGuard } = await import("../safety/guard.js");
    const { defaultSettings } = await import("../db/settings.js");
    const sent: Array<{ token: string; last: boolean; options?: unknown }> = [];
    const ended: string[] = [];
    const emergencies: Array<[string, string]> = [];
    const gateway = new LlmGateway({ conversation: [script], summary: [script], verification: [script] }, 1000, silentLogger);
    const session = new CallSession({
      gateway,
      transport: { sendText: (token, last, options) => sent.push({ token, last, options }), end: (reason) => ended.push(reason) },
      brief: { persona: { clubName: "Club", residentPreferredName: "Maggie" } },
      greeting: "Hello.",
      channel: "phone",
      latency: new LatencyRecorder(),
      logger: silentLogger,
      goodbyeDelayMs: () => 0,
      emergencyReminderMs: timing.emergencyReminderMs ?? 60_000,
      emergencyMaxMs: timing.emergencyMaxMs,
      toolbox,
      safety: {
        guard: new EmergencyGuard(defaultSettings.emergencyPhrases, defaultSettings.emergencyExceptions),
        onEmergency: async (phrase, _utterance, source) => {
          emergencies.push([phrase, source]);
        },
      },
    });
    return { session, sent, ended, emergencies };
  }

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("plays the fixed script and alerts without asking the model, then stays on the line", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("should never be said")] }]);
    const { session, sent, ended, emergencies } = await safeSession(provider);
    await session.handlePrompt("I fell in the kitchen and I can't get up");
    expect(provider.requests).toHaveLength(0);
    expect(sent).toEqual([{ token: expect.stringContaining("nine one one"), last: true, options: { interruptible: false, preemptible: true } }]);
    expect(emergencies).toEqual([["I fell", "words"]]);
    await wait(20);
    expect(ended).toEqual([]);
    expect(session.status).toBe("open");
    await session.close();
  });

  it("repeats what to do when the line goes quiet after an emergency, and never hangs up on the silence", async () => {
    const { session, sent, ended } = await safeSession(new FakeProvider("gemini", []), undefined, { emergencyReminderMs: 10 });
    await session.handlePrompt("I fell");
    await wait(60);
    const reminders = sent.filter((item) => item.token === STILL_HERE_LINE);
    expect(reminders.length).toBeGreaterThanOrEqual(2);
    expect(ended).toEqual([]);
    await session.close();
  });

  it("ends a silent emergency line only after the longest wait, with the safety line", async () => {
    const { session, sent, ended } = await safeSession(new FakeProvider("gemini", []), undefined, { emergencyReminderMs: 5, emergencyMaxMs: 30 });
    await session.handlePrompt("I fell");
    await wait(120);
    expect(sent.at(-1)?.token).toBe(SAFETY_LINE);
    expect(ended).toEqual(["emergency_silence"]);
  });

  it("closes on the first goodbye after an emergency, even when the model forgets to end the call", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("Goodbye, Walt.")] }]);
    const { session, sent, ended } = await safeSession(provider);
    await session.handlePrompt("I'm fail. Help me.");
    await session.handlePrompt("Bye.");
    expect(sent.slice(-2)).toEqual([
      { token: "", last: true, options: undefined },
      { token: SAFETY_LINE, last: true, options: { interruptible: false } },
    ]);
    await wait(5);
    expect(ended).toEqual(["done"]);
  });

  it("keeps talking after an emergency and ends on their goodbye with the safety line", async () => {
    const provider = new FakeProvider("gemini", [
      { events: [text("I'm here. Are you hurt?")] },
      { events: [text("Take care, Maggie."), endCall("done")] },
    ]);
    const { session, sent, ended, emergencies } = await safeSession(provider);
    await session.handlePrompt("I just fell");
    await session.handlePrompt("My knee hurts");
    expect(provider.requests[0]?.messages[0]?.content).toMatch(/An emergency is open on this call/);
    await session.handlePrompt("I fell again, I can't get up");
    expect(emergencies).toHaveLength(1);
    await session.handlePrompt("Okay, bye");
    expect(sent.map((item) => item.token).join("")).toMatch(/Take care, Maggie\. If you are hurt or it gets worse/);
    await wait(5);
    expect(ended).toEqual(["done"]);
  });

  it("catches a fall said in other words", async () => {
    const provider = new FakeProvider("gemini", []);
    const { session, emergencies } = await safeSession(provider);
    await session.handlePrompt("I just fall");
    expect(provider.requests).toHaveLength(0);
    expect(emergencies).toEqual([["I fell", "words"]]);
    await session.close();
  });

  it("plays the same fixed script when the model reports an emergency the words missed", async () => {
    const provider = new FakeProvider("gemini", [{ events: [toolCall("report_emergency", { what: "a fall" })] }]);
    const { session, sent, ended, emergencies } = await safeSession(provider, emergencyToolbox);
    await session.handlePrompt("I slipped on the ice and my leg is bent wrong");
    expect(emergencies).toEqual([["a fall", "model"]]);
    expect(sent.at(-1)).toEqual({ token: EMERGENCY_SCRIPT, last: true, options: { interruptible: false, preemptible: true } });
    expect(EMERGENCY_SCRIPT).toMatch(/can't make that call for you/);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ended).toEqual([]);
    await session.close();
  });

  it("adds the safety line to the goodbye after the coordinator was alerted", async () => {
    const provider = new FakeProvider("gemini", [
      { events: [toolCall("escalate_urgent", { reason: "no heat" })] },
      { events: [text("Someone will be in touch.")] },
      { events: [text("Goodbye, Maggie."), endCall("done")] },
    ]);
    const { session, sent, ended } = await safeSession(provider, emergencyToolbox);
    await session.handlePrompt("My heat is off");
    await session.handlePrompt("bye");
    const spoken = sent.map((item) => item.token).join("");
    expect(spoken).toMatch(/Goodbye, Maggie\. If you are hurt or it gets worse, please hang up and call nine one one/);
    expect(session.history.at(-2)?.content).toContain(SAFETY_LINE);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ended).toEqual(["done"]);
  });

  it("lets ordinary sentences through to the model", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("A nap sounds lovely.")] }]);
    const { session, emergencies } = await safeSession(provider);
    await session.handlePrompt("I fell asleep in my chair after lunch");
    expect(emergencies).toEqual([]);
    expect(provider.requests).toHaveLength(1);
  });
});
