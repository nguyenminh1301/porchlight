import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import { LlmGateway } from "../llm/gateway.js";
import { runSchedulerTick } from "../scheduler/scheduler.js";
import { Dialer } from "../calls/dialer.js";
import { LogOnlySmsSender } from "../sms/sender.js";
import { silentLogger } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";
import { SampleForecast } from "../weather/forecast.js";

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
  await runSchedulerTick({
    db,
    sms: new LogOnlySmsSender(),
    dialer: new Dialer(config, db),
    weather,
    logger: { ...silentLogger, info: () => undefined },
    now: () => NOW,
    autoDial: false,
  });
  app = await buildApp({ db, config, gateway: new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger), now: () => NOW, weather });
  return { db, app };
}

describe("GET /api/overview", () => {
  it("tells the sample story's evening", async () => {
    const { app } = await setup();
    const body = (await app.inject({ url: "/api/overview" })).json();
    expect(body).toMatchObject({
      dateLabel: "Thursday, Dec 17",
      greeting: "Good evening, Jordan",
      stats: { callsFinished: 18, callsTonight: 24, needsWaiting: 3, onShift: 6, checkSoon: 2 },
      coldSnap: { extraCalls: 4 },
      live: { resident: { name: "Maggie Ellison" } },
      upNext: { time: "7:30 PM", resident: { name: "Walt Brennan" }, chips: ["Lives alone", "Likes hockey", "Hard of hearing"] },
    });
    expect(body.needs.map((need: { resident: { id: string } }) => need.resident.id)).toEqual(["maggie", "raj", "lan"]);
    expect(body.calls.map((call: { status: { label: string } }) => call.status.label)).toEqual([
      "On the call",
      "Done \u00b7 9 min",
      "Done \u00b7 14 min",
      "No answer \u00b7 retry 8 PM",
      "Up next",
    ]);
    expect(body.onShift.map((volunteer: { id: string }) => volunteer.id)).toEqual(["wren", "theo", "ama"]);
  });
});

describe("POST /api/needs/:id/assign", () => {
  it("confirms the offered student", async () => {
    const { app, db } = await setup();
    const response = await app.inject({ method: "POST", url: "/api/needs/n-maggie-steps/assign", payload: { volunteerId: "theo" } });
    expect(response.statusCode).toBe(200);
    expect(db.prepare("SELECT status FROM needs WHERE id = 'n-maggie-steps'").get()).toEqual({ status: "assigned" });
    expect(db.prepare("SELECT status FROM assignments WHERE need_id = 'n-maggie-steps'").all()).toEqual([{ status: "accepted" }]);
    const again = await app.inject({ method: "POST", url: "/api/needs/n-maggie-steps/assign", payload: { volunteerId: "theo" } });
    expect(again.statusCode).toBe(409);
  });

  it("assigns someone by hand when nobody was offered it", async () => {
    const { app, db } = await setup();
    await app.inject({ method: "POST", url: "/api/needs/n-lan-ride/assign", payload: { volunteerId: "marcus" } });
    expect(db.prepare("SELECT volunteer_id, status FROM assignments WHERE need_id = 'n-lan-ride'").get()).toEqual({ volunteer_id: "marcus", status: "accepted" });
  });

  it("lists alerts not yet seen, and takes one off once it is marked seen", async () => {
    const { app, db } = await setup();
    const { escalate } = await import("../safety/escalation.js");
    const id = await escalate({ db, sms: new LogOnlySmsSender(), logger: silentLogger, now: () => NOW }, { residentId: "walt", callId: null, kind: "emergency", message: 'Said "I fell" on the call and was told to call 911.' });
    const before = (await app.inject({ url: "/api/overview" })).json();
    expect(before.alerts[0]).toMatchObject({ id, kind: "emergency", label: "Emergency", resident: { id: "walt" }, message: expect.stringContaining("I fell") });
    expect((await app.inject({ method: "POST", url: `/api/alerts/${id}/seen` })).statusCode).toBe(200);
    const after = (await app.inject({ url: "/api/overview" })).json();
    expect(after.alerts.find((alert: { id: string }) => alert.id === id)).toBeUndefined();
    expect((await app.inject({ method: "POST", url: "/api/alerts/al-nope/seen" })).statusCode).toBe(404);
  });
});
