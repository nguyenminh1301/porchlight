import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import { LlmGateway } from "../llm/gateway.js";
import { silentLogger } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";

const NOW = new Date("2026-12-18T00:14:00Z");
let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function setup(env: Record<string, string> = {}) {
  app = await buildApp({ db: seededDb(NOW), config: loadConfig({ NODE_ENV: "test", ...env }), gateway: new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger), now: () => NOW });
  return app;
}
const change = { method: "PUT" as const, url: "/api/settings", payload: { chatCapTurns: 7 } };

describe("password for changes", () => {
  it("leaves everything open when no password is set", async () => {
    const app = await setup();
    expect((await app.inject(change)).statusCode).toBe(200);
  });

  it("lets anyone read but needs the password to change", async () => {
    const app = await setup({ ADMIN_TOKEN: "lantern-42" });
    expect((await app.inject({ url: "/api/settings" })).statusCode).toBe(200);
    expect((await app.inject(change)).statusCode).toBe(401);
    expect((await app.inject({ ...change, headers: { authorization: "Bearer wrong" } })).statusCode).toBe(401);
    expect((await app.inject({ ...change, headers: { authorization: "Bearer lantern-42" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/needs/n-1/assign", payload: {} })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/auth/check", headers: { authorization: "Bearer lantern-42" } })).statusCode).toBe(204);
  });

  it("keeps the simulator open for anyone trying the demo", async () => {
    const app = await setup({ ADMIN_TOKEN: "lantern-42" });
    const response = await app.inject({ method: "POST", url: "/api/simulator/no-answer", payload: { residentId: "walt" } });
    expect(response.statusCode).not.toBe(401);
  });

  it("stops an address after ten wrong passwords", async () => {
    const app = await setup({ ADMIN_TOKEN: "lantern-42" });
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await app.inject({ ...change, headers: { authorization: `Bearer guess-${attempt}` } })).statusCode).toBe(401);
    }
    expect((await app.inject({ ...change, headers: { authorization: "Bearer lantern-42" } })).statusCode).toBe(429);
  });
});
