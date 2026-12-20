import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import { LlmGateway } from "../llm/gateway.js";
import { silentLogger } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";
import { csvCell } from "./volunteers.js";

const NOW = new Date("2026-12-18T00:14:00Z");
let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function setup() {
  const db = seededDb(NOW);
  app = await buildApp({ db, config: loadConfig({ NODE_ENV: "test" }), gateway: new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger), now: () => NOW });
  return { db, app };
}

describe("GET /api/volunteers", () => {
  it("matches the sample story's numbers", async () => {
    const { app } = await setup();
    const body = (await app.inject({ url: "/api/volunteers" })).json();
    expect(body.stats).toEqual({ students: 14, onShift: 6, hours: 48.5, done: 24 });
    expect(body.volunteers[0]).toMatchObject({ name: "Wren Callahan", status: { kind: "busy", text: "Bringing soup to Asha" }, hours: 9.5, done: 5 });
    expect(body.volunteers.find((volunteer: { id: string }) => volunteer.id === "hana").status.text).toBe("Off tonight \u00b7 back Mon");
    expect(body.toCheck.map((report: { name: string }) => report.name)).toEqual(["Ama", "Femi", "Theo", "Wren"]);
    expect(body.idle).toEqual([{ name: "Ivy Chen", photoKey: null }]);
  });
});

describe("hours", () => {
  it("approves reported hours, which then appear in the export", async () => {
    const { app } = await setup();
    const before = (await app.inject({ url: "/api/volunteers/hours.csv" })).body;
    expect(before).not.toContain("Replace the porch light bulb");
    const response = await app.inject({ method: "POST", url: "/api/volunteers/hours/approve", payload: { ids: ["a-d23"] } });
    expect(response.json()).toEqual({ approved: 1 });
    const after = await app.inject({ url: "/api/volunteers/hours.csv" });
    expect(after.headers["content-type"]).toContain("text/csv");
    expect(after.body.split("\n")[0]).toBe("Student,Date,Task,Area,Hours,Role");
    expect(after.body).toContain("Ama Owusu,2026-12-16,Replace the porch light bulb,Alder Lane,0.5,lead");
  });

  it("keeps a cell from being read as a formula", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("Tea, cards")).toBe('"Tea, cards"');
  });
});
