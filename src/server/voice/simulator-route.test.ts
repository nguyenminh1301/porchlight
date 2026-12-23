import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import type { Database } from "../db/database.js";
import { LlmGateway } from "../llm/gateway.js";
import { LogOnlySmsSender } from "../sms/sender.js";
import { FakeProvider, silentLogger, text, type FakeReply } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";

let app: FastifyInstance | undefined;
let db: Database;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

type Message = { type: string; [key: string]: unknown };

async function start(script: FakeReply[], env: Record<string, string> = {}) {
  db = seededDb();
  const provider = new FakeProvider("gemini", script);
  const gateway = new LlmGateway({ conversation: [provider], summary: [provider], verification: [provider] }, 1000, silentLogger);
  const sms = new LogOnlySmsSender();
  app = await buildApp({ db, gateway, sms, config: loadConfig({ NODE_ENV: "test", ...env }) });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return { base: `ws://127.0.0.1:${address.port}`, provider, sms };
}

function open(url: string) {
  const socket = new WebSocket(url);
  const messages: Message[] = [];
  const waiters: Array<{ test: (m: Message) => boolean; resolve: (m: Message) => void }> = [];
  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString()) as Message;
    messages.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.test(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  });
  const until = (test: (m: Message) => boolean) =>
    new Promise<Message>((resolve) => {
      const found = messages.find(test);
      if (found) resolve(found);
      else waiters.push({ test, resolve });
    });
  const closed = new Promise<number>((resolve) => socket.on("close", (code) => resolve(code)));
  return { socket, messages, until, closed };
}

describe("call simulator", () => {
  it("greets, then answers in streamed tokens with the resident's memory", async () => {
    const { base, provider } = await start([{ events: [text("Glad "), text("you're well, Walt.")] }]);
    const call = open(`${base}/ws/simulator?residentId=walt`);
    const ready = await call.until((m) => m.type === "ready");
    expect(ready.greeting).toBe("Hi Walt, it's Porchlight, the Elm Street Student Club's AI assistant. Is now a good time for a quick chat?");
    expect(ready.knew).toMatchObject({ followUp: true });
    call.socket.send(JSON.stringify({ type: "say", text: "Sure, I've got a few minutes." }));
    await call.until((m) => m.type === "token" && m.last === true);
    const said = call.messages.filter((m) => m.type === "token").map((m) => m.text).join("");
    expect(said).toBe("Glad you're well, Walt.");
    expect(provider.requests[0]?.messages[0]?.content).toContain("Ask about the Saturday hockey game");
    call.socket.close();
  });

  it("runs the emergency guard without texting anyone for real", async () => {
    const { base, provider, sms } = await start([]);
    const call = open(`${base}/ws/simulator?residentId=maggie`);
    await call.until((m) => m.type === "ready");
    call.socket.send(JSON.stringify({ type: "say", text: "I fell in the kitchen and I can't get up." }));
    const event = await call.until((m) => m.type === "event" && m.kind === "emergency");
    expect(event).toMatchObject({ phrase: "I fell", source: "words" });
    // Porchlight stays on the line after an emergency; the resident hangs up.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(call.messages.some((m) => m.type === "ended")).toBe(false);
    call.socket.send(JSON.stringify({ type: "hangup" }));
    await call.until((m) => m.type === "ended");
    // Only the post-call summary may reach the model; the conversation never does.
    expect(provider.requests.filter((request) => request.tools?.length)).toHaveLength(0);
    expect(sms.sent).toHaveLength(0);
    const alert = db.prepare("SELECT kind FROM alerts WHERE resident_id = 'maggie' ORDER BY created_at DESC LIMIT 1").get();
    expect(alert).toEqual({ kind: "emergency" });
  });

  it("reports tool use, such as a logged need", async () => {
    const { base } = await start([
      {
        events: [
          {
            type: "tool_call",
            call: { id: "t1", name: "create_need", arguments: '{"type":"groceries","description":"Milk and bread","urgency":"normal"}' },
          },
        ],
      },
      { events: [text("I've noted that.")] },
    ]);
    const call = open(`${base}/ws/simulator?residentId=raj`);
    await call.until((m) => m.type === "ready");
    call.socket.send(JSON.stringify({ type: "say", text: "I'm running low on groceries" }));
    const event = await call.until((m) => m.type === "event" && m.tool === "create_need");
    expect(event.arguments).toMatchObject({ description: "Milk and bread" });
    const topic = await call.until((m) => m.type === "event" && m.tool === "log_checkin");
    expect(topic.arguments).toEqual({ slot: "food", value: "asked for help: Milk and bread" });
    const match = await call.until((m) => m.type === "event" && m.kind === "match");
    expect(Array.isArray(match.reasons)).toBe(true);
    call.socket.close();
  });

  it("plays the 911 script when the model hears an emergency the words missed", async () => {
    const { base } = await start([
      { events: [{ type: "tool_call", call: { id: "t1", name: "report_emergency", arguments: '{"what":"a fall"}' } }] },
    ]);
    const call = open(`${base}/ws/simulator?residentId=walt`);
    await call.until((m) => m.type === "ready");
    call.socket.send(JSON.stringify({ type: "say", text: "I slipped and my hip hurts a lot" }));
    const event = await call.until((m) => m.type === "event" && m.kind === "emergency");
    expect(event).toMatchObject({ phrase: "a fall", source: "model" });
    await call.until((m) => m.type === "token" && m.last === true && /nine one one yourself/.test(String(m.text)));
    const said = call.messages.filter((m) => m.type === "token").map((m) => m.text).join("");
    expect(said).toMatch(/hang up now and call nine one one yourself/);
    const alert = db.prepare("SELECT kind, message FROM alerts WHERE resident_id = 'walt' ORDER BY created_at DESC LIMIT 1").get() as { kind: string; message: string };
    expect(alert.kind).toBe("emergency");
    expect(alert.message).toMatch(/Described a fall on the call/);
    call.socket.close();
  });

  it("refuses an unknown resident and over-long messages", async () => {
    const { base } = await start([]);
    const unknown = open(`${base}/ws/simulator?residentId=nobody`);
    expect(await unknown.closed).toBe(1008);
    const call = open(`${base}/ws/simulator?residentId=walt`);
    await call.until((m) => m.type === "ready");
    call.socket.send(JSON.stringify({ type: "say", text: "x".repeat(301) }));
    expect((await call.until((m) => m.type === "error")).message).toMatch(/300 characters/);
    call.socket.close();
  });

  it("stops new calls at the hourly cap", async () => {
    const { base } = await start([], { SIMULATOR_CALLS_PER_HOUR: "1" });
    const first = open(`${base}/ws/simulator?residentId=walt`);
    await first.until((m) => m.type === "ready");
    const second = open(`${base}/ws/simulator?residentId=walt`);
    expect(await second.closed).toBe(1013);
    first.socket.close();
  });

  it("practices a missed call and books a retry", async () => {
    await start([]);
    const response = await app!.inject({ method: "POST", url: "/api/simulator/no-answer", payload: { residentId: "walt" } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ alerted: false, retry: expect.any(String) });
  });
});
