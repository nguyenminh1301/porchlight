import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { Dialer } from "../calls/dialer.js";
import { loadConfig } from "../config.js";
import { LlmGateway } from "../llm/gateway.js";
import { runSchedulerTick } from "../scheduler/scheduler.js";
import { LogOnlySmsSender } from "../sms/sender.js";
import { silentLogger } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";
import { SampleForecast } from "../weather/forecast.js";
import { planLabel, shortSummary } from "./residents.js";

const NOW = new Date("2026-12-18T00:14:00Z");
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function setup() {
  const db = seededDb(NOW);
  const config = loadConfig({ NODE_ENV: "test" });
  const weather = new SampleForecast("America/Toronto", () => NOW);
  const logger = { ...silentLogger, info: () => undefined };
  await runSchedulerTick({ db, sms: new LogOnlySmsSender(), dialer: new Dialer(config, db), weather, logger, now: () => NOW, autoDial: false });
  app = await buildApp({ db, config, gateway: new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger), now: () => NOW, weather });
  return { db, app };
}

describe("helpers", () => {
  it("shortens summaries and writes plans", () => {
    expect(shortSummary("Low on groceries, cannot get out in the snow.")).toBe("Low on groceries");
    expect(planLabel(["thu", "tue"], "19:00")).toBe("Tuesdays and Thursdays, 7:00 PM");
  });
});

describe("GET /api/residents", () => {
  it("lists closer-contact residents first with their calls and needs", async () => {
    const { app } = await setup();
    const body = (await app.inject({ url: "/api/residents" })).json();
    expect(body.residents).toHaveLength(24);
    expect(body.coldSnapCalls).toBe(4);
    expect(body.residents.slice(0, 3)).toMatchObject([
      { id: "maggie", careLevel: "red", lastCall: { live: true }, nextCall: "Sat, 7:00 PM", needs: { label: "1 open" } },
      { id: "lan", careLevel: "yellow", lastCall: { when: "Tonight, 6:05 PM", what: "No answer" }, nextCall: "Tonight, 8:00 PM" },
      { id: "raj", careLevel: "yellow", lastCall: { what: "Low on groceries" } },
    ]);
  });
});

describe("GET /api/residents/:id", () => {
  it("explains Maggie's level and what Porchlight remembers", async () => {
    const { app } = await setup();
    const body = (await app.inject({ url: "/api/residents/maggie" })).json();
    expect(body).toMatchObject({
      name: "Maggie Ellison",
      facts: ["81", "Alder Lane", "Lives alone"],
      careChanged: "Changed tonight at 7:14 PM",
      stats: { calls: 4, since: "Dec 3", needsDone: 2, nextCall: "Sat, 7:00 PM" },
      plan: { regular: "Tuesdays and Thursdays, 7:00 PM", extra: [{ label: "Saturday, Dec 19, 7:00 PM" }], noAnswer: "Try again in 2 hours, then alert you" },
      contacts: { emergency: { name: "Daniel Ellison, son" } },
    });
    expect(body.why).toContain("a risk heard on the call (icy porch steps");
    expect(body.needs[0]).toMatchObject({ line: "Logged tonight \u00b7 Theo is 0.3 mi away", assign: { volunteerId: "theo" } });
    expect(body.remembers.map((memory: { source: string }) => memory.source)).toContain("Added by Jordan");
  });

  it("answers 404 for someone unknown", async () => {
    const { app } = await setup();
    expect((await app.inject({ url: "/api/residents/nobody" })).statusCode).toBe(404);
  });
});

describe("resident changes", () => {
  it("adds a note the agent will see", async () => {
    const { app, db } = await setup();
    const response = await app.inject({ method: "POST", url: "/api/residents/walt/notes", payload: { text: "Prefers the radio off during calls" } });
    expect(response.statusCode).toBe(200);
    expect((db.prepare("SELECT coordinator_facts FROM residents WHERE id = 'walt'").get() as { coordinator_facts: string }).coordinator_facts).toContain("radio off");
  });

  it("changes the call plan and rebooks the coming calls", async () => {
    const { app, db } = await setup();
    const response = await app.inject({ method: "PUT", url: "/api/residents/rosa/plan", payload: { callDays: ["mon"], callTime: "10:30" } });
    expect(response.statusCode).toBe(200);
    const next = db.prepare("SELECT scheduled_for FROM calls WHERE resident_id = 'rosa' AND status = 'scheduled' AND scheduled_for > ? ORDER BY scheduled_for LIMIT 1").get(NOW.toISOString()) as {
      scheduled_for: string;
    };
    expect(next.scheduled_for).toBe("2026-12-21T15:30:00.000Z");
    expect((await app.inject({ method: "PUT", url: "/api/residents/rosa/plan", payload: { callDays: [], callTime: "10:30" } })).statusCode).toBe(400);
  });
});
