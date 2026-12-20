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

async function shell(env: Record<string, string>) {
  app = await buildApp({ db: seededDb(NOW), config: loadConfig({ NODE_ENV: "test", ...env }), gateway: new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger), now: () => NOW });
  return (await app.inject({ url: "/api/shell" })).json();
}

describe("GET /api/shell", () => {
  it("says whether a real call can be placed", async () => {
    expect((await shell({})).phoneReady).toBe(false);
    const ready = await shell({
      TWILIO_ACCOUNT_SID: "AC-test",
      TWILIO_AUTH_TOKEN: "token",
      TWILIO_PHONE_NUMBER: "+15550100000",
      DEMO_DIAL_TO: "+15550100001",
      PUBLIC_BASE_URL: "https://porchlight.example",
    });
    expect(ready.phoneReady).toBe(true);
  });
});
