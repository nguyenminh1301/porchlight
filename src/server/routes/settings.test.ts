import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import { readSettings } from "../db/settings.js";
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
  const db = seededDb(NOW);
  app = await buildApp({ db, config: loadConfig({ NODE_ENV: "test", ...env }), gateway: new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger), now: () => NOW });
  return { db, app };
}

describe("GET /api/settings", () => {
  it("shows the rules, the call window and the model set", async () => {
    const { app } = await setup();
    const body = (await app.inject({ url: "/api/settings" })).json();
    expect(body.settings.checkinSlots).toEqual(["warmth", "food", "errands", "social", "mood"]);
    expect(body.settings.care.riskHeard).toBe(6);
    expect(body.callWindow).toEqual({ from: "6:00 PM", to: "8:30 PM" });
    expect(body.ai).toMatchObject({ profile: "dev", models: { conversation: "Gemini", summary: "Gemini", verification: "Gemini" }, hasBackup: false });
    expect(body.savedAt).toBeNull();
  });

  it("names DeepSeek only when the showcase set has a key", async () => {
    const { app } = await setup({ LLM_PROFILE: "showcase", DEEPSEEK_API_KEY: "test" });
    const body = (await app.inject({ url: "/api/settings" })).json();
    expect(body.ai).toMatchObject({ profile: "showcase", models: { conversation: "DeepSeek", verification: "DeepSeek" }, hasBackup: true });
  });
});

describe("PUT /api/settings", () => {
  it("saves rules and the coordinator phone, then reset puts the rules back", async () => {
    const { app, db } = await setup();
    const saved = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { checkinSlots: ["mood", "warmth"], retry: { delayMinutes: 90, maxRetries: 1 }, emergencyPhrases: ["I fell", "chest pain", "I smell gas", "I'm bleeding"], coordinatorPhone: "(613) 555-0101" },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().savedAt).toBe("Dec 17");
    expect(readSettings(db).checkinSlots).toEqual(["mood", "warmth"]);
    expect(readSettings(db).retry).toEqual({ delayMinutes: 90, maxRetries: 1 });
    expect(readSettings(db).emergencyPhrases).toContain("I'm bleeding");
    expect(saved.json().settings.coordinatorPhone).toBe("(613) 555-0101");

    const reset = (await app.inject({ method: "POST", url: "/api/settings/reset" })).json();
    expect(reset.settings.checkinSlots).toEqual(["warmth", "food", "errands", "social", "mood"]);
    expect(reset.settings.coordinatorPhone).toBe("(613) 555-0101");
  });

  it("refuses values that would switch a rule off", async () => {
    const { app } = await setup();
    const bad = [
      { emergencyPhrases: ["I fell"] },
      { checkinSlots: ["weather"] },
      { checkinSlots: [] },
      { care: { ...(await app.inject({ url: "/api/settings" })).json().settings.care, redFrom: 3, yellowFrom: 4 } },
      { matching: { skill: 9, distance: 2, availability: 3, continuity: 1, load: 1, offerTimeoutMinutes: 20 } },
      { coordinatorPhone: "call me" },
      { chatCapTurns: 6, unknown: true },
    ];
    for (const payload of bad) {
      expect((await app.inject({ method: "PUT", url: "/api/settings", payload })).statusCode, JSON.stringify(payload)).toBe(400);
    }
  });
});
