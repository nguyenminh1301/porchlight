import { seededDb } from "../testing/seeded-db.js";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import { LlmGateway } from "../llm/gateway.js";
import { silentLogger } from "../testing/fake-llm.js";
import { computeTwilioSignature } from "../twilio/signature.js";
import type { OutboundCallRequest } from "../twilio/calls.js";

const phoneEnv = {
  NODE_ENV: "test",
  PUBLIC_BASE_URL: "https://porchlight.test",
  TWILIO_ACCOUNT_SID: "AC_test",
  TWILIO_AUTH_TOKEN: "auth-token",
  TWILIO_PHONE_NUMBER: "+15550100000",
  DEMO_DIAL_TO: "+15550100001",
  ADMIN_TOKEN: "admin-secret",
  MAX_CALLS_PER_HOUR: "2",
};
const gateway = new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger);
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function appWith(env: Record<string, string>, placed: OutboundCallRequest[] = []) {
  app = await buildApp({ db: seededDb(),
    config: loadConfig(env),
    gateway,
    placeCall: async (request) => {
      placed.push(request);
      return `CA${placed.length}`;
    },
  });
  return app;
}

const auth = { authorization: "Bearer admin-secret" };

describe("POST /api/calls", () => {
  it("needs the admin token", async () => {
    const server = await appWith(phoneEnv);
    const response = await server.inject({ method: "POST", url: "/api/calls", payload: {} });
    expect(response.statusCode).toBe(401);
  });

  it("refuses when phone calls are not configured", async () => {
    const server = await appWith({ NODE_ENV: "test" });
    const response = await server.inject({ method: "POST", url: "/api/calls", payload: {} });
    expect(response.statusCode).toBe(503);
  });

  it("dials only the demo number and connects the relay", async () => {
    const placed: OutboundCallRequest[] = [];
    const server = await appWith(phoneEnv, placed);
    const response = await server.inject({ method: "POST", url: "/api/calls", headers: auth, payload: { residentId: "walt" } });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ callSid: "CA1", callId: expect.stringMatching(/^c-/) });
    expect(placed[0]).toMatchObject({ to: "+15550100001", from: "+15550100000" });
    expect(placed[0]?.twiml).toContain('url="wss://porchlight.test/relay"');
    expect(placed[0]?.twiml).toContain("Hello Walt, this is Porchlight");
    expect(placed[0]?.twiml).toContain('<Parameter name="residentId" value="walt"/>');
  });

  it("refuses an unknown resident", async () => {
    const server = await appWith(phoneEnv);
    const response = await server.inject({ method: "POST", url: "/api/calls", headers: auth, payload: { residentId: "nobody" } });
    expect(response.statusCode).toBe(404);
  });

  it("stops at the hourly limit", async () => {
    const server = await appWith(phoneEnv);
    for (let i = 0; i < 2; i += 1) {
      expect((await server.inject({ method: "POST", url: "/api/calls", headers: auth, payload: {} })).statusCode).toBe(201);
    }
    expect((await server.inject({ method: "POST", url: "/api/calls", headers: auth, payload: {} })).statusCode).toBe(429);
  });
});

describe("POST /twilio/relay-ended", () => {
  const params = { CallSid: "CA1", SessionStatus: "completed" };
  const form = new URLSearchParams(params).toString();

  it("hangs up when Twilio signed the request", async () => {
    const server = await appWith(phoneEnv);
    const signature = computeTwilioSignature("auth-token", "https://porchlight.test/twilio/relay-ended", params);
    const response = await server.inject({
      method: "POST",
      url: "/twilio/relay-ended",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
      payload: form,
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("<Hangup/>");
  });

  it("rejects unsigned requests", async () => {
    const server = await appWith(phoneEnv);
    const response = await server.inject({
      method: "POST",
      url: "/twilio/relay-ended",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: form,
    });
    expect(response.statusCode).toBe(403);
  });
});
