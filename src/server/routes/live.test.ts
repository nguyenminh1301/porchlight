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
import { LiveRegistry } from "../voice/live-registry.js";
import { SampleForecast } from "../weather/forecast.js";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function setup(now: Date) {
  const db = seededDb(new Date("2026-12-18T00:14:00Z"));
  const config = loadConfig({ NODE_ENV: "test" });
  const weather = new SampleForecast("America/Toronto", () => now);
  await runSchedulerTick({ db, sms: new LogOnlySmsSender(), dialer: new Dialer(config, db), weather, logger: { ...silentLogger, info: () => undefined }, now: () => now, autoDial: false });
  app = await buildApp({ db, config, gateway: new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger), now: () => now, weather });
  return { db, app };
}

describe("GET /api/live", () => {
  it("shows Maggie's call as far as the clock has got", async () => {
    const { app } = await setup(new Date("2026-12-18T00:14:30Z"));
    const early = (await app.inject({ url: "/api/live" })).json();
    expect(early.call.transcript).toHaveLength(8);
    expect(early.call).toMatchObject({ sample: true, frozenSeconds: expect.any(Number) });
    expect(early.call.frozenSeconds).toBeLessThan(10 * 60);
    expect(early.call.transcript[6]).toMatchObject({ speaker: "event", tone: "red" });
    expect(early.call.careChange).toEqual({ from: "green", to: "red" });
    expect(early.call.helper).toMatchObject({ name: "Theo Mensah", line: "0.3 mi away \u00b7 free until 10 PM", accepted: false });
    expect(early.call.noticed.map((item: { label: string }) => item.label)).toEqual(["Need", "Risk", "Warmth", "Mood"]);
  });

  it("says when no call is live", async () => {
    const { app, db } = await setup(new Date("2026-12-18T00:14:30Z"));
    db.prepare("UPDATE calls SET status = 'completed' WHERE status = 'in_progress'").run();
    const body = (await app.inject({ url: "/api/live" })).json();
    expect(body.call).toBeNull();
    expect(body.next).toMatchObject({ name: "Walt Brennan", when: "Tonight, 7:30 PM" });
  });
});

describe("LiveRegistry", () => {
  it("joins streamed tokens into lines and keeps what is still being said", () => {
    const live = new LiveRegistry();
    const at = new Date("2026-12-18T00:14:00Z");
    live.start("c1");
    live.agentText("c1", "Hello ", false, at);
    live.agentText("c1", "there.", true, at);
    live.residentText("c1", "Hi!", at);
    live.agentText("c1", "How are", false, at);
    expect(live.get("c1")).toEqual({
      lines: [
        { at: at.toISOString(), speaker: "agent", text: "Hello there." },
        { at: at.toISOString(), speaker: "resident", text: "Hi!" },
      ],
      speaking: "How are",
    });
    live.end("c1");
    expect(live.get("c1")).toBeUndefined();
  });
});

describe("currentPhoneCall", () => {
  it("marks the demo call as a sample with its clock stopped, and puts a real call first", async () => {
    const { currentPhoneCall } = await import("../calls/current.js");
    const { createCall, markCallStarted } = await import("../calls/repository.js");
    const db = seededDb(new Date("2026-12-18T00:14:00Z"));
    const sample = currentPhoneCall(db, () => false);
    expect(sample).toMatchObject({ residentId: "maggie", sample: true });
    expect(sample!.frozenSeconds).toBeGreaterThan(60);
    const real = createCall(db, { residentId: "walt", channel: "phone", trigger: "manual", status: "in_progress" });
    markCallStarted(db, real, "CA1", new Date("2026-12-17T00:00:00Z"));
    expect(currentPhoneCall(db, (id) => id === real)).toEqual({
      id: real,
      residentId: "walt",
      startedAt: "2026-12-17T00:00:00.000Z",
      sample: false,
      frozenSeconds: null,
    });
  });
});
