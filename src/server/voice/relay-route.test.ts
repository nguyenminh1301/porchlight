import { seededDb } from "../testing/seeded-db.js";
import { createCall } from "../calls/repository.js";
import type { Database } from "../db/database.js";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import { LlmGateway } from "../llm/gateway.js";
import { FakeProvider, silentLogger, text } from "../testing/fake-llm.js";
import { computeTwilioSignature } from "../twilio/signature.js";

let app: FastifyInstance | undefined;
let db: Database;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(provider: FakeProvider) {
  db = seededDb();
  const gateway = new LlmGateway({ conversation: [provider], summary: [provider], verification: [provider] }, 1000, silentLogger);
  app = await buildApp({ db,
    config: loadConfig({ NODE_ENV: "test", PUBLIC_BASE_URL: "https://porchlight.test", TWILIO_AUTH_TOKEN: "auth-token" }),
    gateway,
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return `ws://127.0.0.1:${address.port}/relay`;
}

function connect(url: string, signature?: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers: signature ? { "x-twilio-signature": signature } : {} });
    socket.once("open", () => resolve(socket));
    socket.once("unexpected-response", (_request, response) => reject(new Error(`HTTP ${response.statusCode}`)));
    socket.once("error", reject);
  });
}

describe("/relay WebSocket", () => {
  it("closes the socket when the call is unknown", async () => {
    const url = await start(new FakeProvider("gemini", []));
    const socket = await connect(url, computeTwilioSignature("auth-token", "wss://porchlight.test/relay"));
    const closed = new Promise<number>((resolve) => socket.on("close", (code) => resolve(code)));
    socket.send(JSON.stringify({ type: "setup", callSid: "CA9", customParameters: { callId: "c-made-up" } }));
    expect(await closed).toBe(1008);
  });

  it("rejects a handshake without a valid signature", async () => {
    const url = await start(new FakeProvider("gemini", []));
    await expect(connect(url)).rejects.toThrow("HTTP 403");
    await expect(connect(url, "bogus")).rejects.toThrow("HTTP 403");
  });

  it("answers a prompt with streamed text tokens", async () => {
    const provider = new FakeProvider("gemini", [{ events: [text("Lovely "), text("to hear.")] }]);
    const url = await start(provider);
    const socket = await connect(url, computeTwilioSignature("auth-token", "wss://porchlight.test/relay"));
    const received: Array<{ type: string; token?: string; last?: boolean }> = [];
    const done = new Promise<void>((resolve) => {
      socket.on("message", (raw) => {
        const message = JSON.parse(raw.toString()) as { type: string; token?: string; last?: boolean };
        received.push(message);
        if (message.last) resolve();
      });
    });
    const callId = createCall(db, { residentId: "walt", channel: "phone", trigger: "manual", status: "dialing" });
    socket.send(JSON.stringify({ type: "setup", callSid: "CA1", customParameters: { callId, residentId: "walt" } }));
    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "I'm well, thank you", last: true }));
    await done;
    socket.close();
    expect(received.map((m) => m.token).join("")).toBe("Lovely to hear.");
    expect(received.at(-1)).toMatchObject({ type: "text", last: true });
    const system = provider.requests[0]?.messages[0]?.content ?? "";
    expect(system).toContain("Walt");
    expect(system).toContain("Ask about the Saturday hockey game");
    const call = db.prepare("SELECT status, provider_sid FROM calls WHERE id = ?").get(callId) as { status: string; provider_sid: string };
    expect(call).toEqual({ status: "in_progress", provider_sid: "CA1" });
  });
});
