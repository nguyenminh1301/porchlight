import { openDatabase } from "../db/database.js";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import { LlmGateway } from "../llm/gateway.js";
import { FakeProvider, silentLogger, text } from "../testing/fake-llm.js";
import { computeTwilioSignature } from "../twilio/signature.js";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(provider: FakeProvider) {
  const gateway = new LlmGateway({ conversation: [provider], summary: [provider], verification: [provider] }, 1000, silentLogger);
  app = await buildApp({ db: openDatabase(":memory:"),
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
    socket.send(JSON.stringify({ type: "setup", callSid: "CA1", customParameters: { preferredName: "Maggie" } }));
    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "I'm well, thank you", last: true }));
    await done;
    socket.close();
    expect(received.map((m) => m.token).join("")).toBe("Lovely to hear.");
    expect(received.at(-1)).toMatchObject({ type: "text", last: true });
    expect(provider.requests[0]?.messages[0]?.content).toContain("Maggie");
  });
});
