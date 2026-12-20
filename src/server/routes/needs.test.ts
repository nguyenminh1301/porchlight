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

const NOW = new Date("2026-12-18T00:20:00Z"); // 7:20 PM, after Theo's offer went out
let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function setup() {
  const db = seededDb(new Date("2026-12-18T00:14:00Z"));
  const config = loadConfig({ NODE_ENV: "test" });
  const weather = new SampleForecast("America/Toronto", () => NOW);
  const sms = new LogOnlySmsSender();
  await runSchedulerTick({ db, sms, dialer: new Dialer(config, db), weather, logger: { ...silentLogger, info: () => undefined }, now: () => NOW, autoDial: false });
  app = await buildApp({ db, config, sms, gateway: new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger), now: () => NOW, weather });
  return { db, app, sms };
}

describe("GET /api/needs", () => {
  it("sorts the board like the sample story", async () => {
    const { app } = await setup();
    const body = (await app.inject({ url: "/api/needs" })).json();
    expect(body.waiting.map((need: { id: string }) => need.id)).toEqual(["n-maggie-steps", "n-raj-groceries", "n-lan-ride"]);
    expect(body.waiting[0]).toMatchObject({
      source: "Tonight\u2019s call, 7:15 PM",
      due: "By Fri, 10 AM",
      offeredTo: { name: "Theo Mensah", line: "0.3 mi away \u00b7 free until 10 PM", why: "Has done 2 snow jobs." },
    });
    expect(body.waiting[0].offeredTo.text).toMatch(/^Porchlight: Can you salt and shovel/);
    expect(body.waiting[2]).toMatchObject({ offeredTo: null, due: "Fri, 2 PM", source: "Tue call, Dec 15" });
    expect(body.inProgress[0]).toMatchObject({ student: { name: "Wren Callahan", line: "Said YES by text at 6:58 PM", onTheWay: true }, due: "Due tonight by 8 PM" });
    expect(body.done.length).toBeGreaterThan(0);
  });
});

describe("need actions", () => {
  it("lists students for a need nobody is free for", async () => {
    const { app } = await setup();
    const body = (await app.inject({ url: "/api/needs/n-lan-ride/candidates" })).json();
    expect(body.candidates[0]).toMatchObject({ id: "diego", free: false });
  });

  it("marks a taken need done with hours", async () => {
    const { app, db } = await setup();
    const response = await app.inject({ method: "POST", url: "/api/needs/n-asha-soup/done", payload: { hours: 1.4 } });
    expect(response.statusCode).toBe(200);
    expect(db.prepare("SELECT status FROM needs WHERE id = 'n-asha-soup'").get()).toEqual({ status: "done" });
    expect(db.prepare("SELECT hours FROM assignments WHERE need_id = 'n-asha-soup'").get()).toEqual({ hours: 1.5 });
    expect((await app.inject({ method: "POST", url: "/api/needs/n-lan-ride/done", payload: { hours: 1 } })).statusCode).toBe(409);
  });

  it("adds a need by hand and offers it at once", async () => {
    const { app, sms } = await setup();
    const response = await app.inject({
      method: "POST",
      url: "/api/needs",
      payload: { residentId: "walt", type: "errand", description: "Pick up AA batteries", dueBy: "2026-12-17T21:30" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ offered: true });
    expect(sms.sent.at(-1)?.body).toMatch(/Pick up AA batteries/);
    const past = await app.inject({ method: "POST", url: "/api/needs", payload: { residentId: "walt", type: "errand", description: "Too late", dueBy: "2026-12-17T10:00" } });
    expect(past.statusCode).toBe(400);
  });
});
