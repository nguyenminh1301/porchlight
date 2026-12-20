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

async function setup() {
  const db = seededDb(NOW);
  app = await buildApp({ db, config: loadConfig({ NODE_ENV: "test" }), gateway: new LlmGateway({ conversation: [], summary: [], verification: [] }, 100, silentLogger), now: () => NOW });
  return { db, app };
}

interface Item {
  time: string;
  kind: string;
  name: string;
  note: string;
  status: { kind: string; text: string } | null;
}

describe("GET /api/schedule", () => {
  it("shows tonight as the sample story tells it", async () => {
    const { app } = await setup();
    const body = (await app.inject({ url: "/api/schedule" })).json();
    expect(body.days).toHaveLength(7);
    expect(body.days[0]).toMatchObject({ date: "2026-12-17", weekday: "Thu", tag: "Today" });
    expect(body.selected.title).toBe("Tonight, Thursday");
    expect(body.selected.finished).toMatchObject({ span: "6:00\u20137:10", count: 18, detail: "2 needs logged \u00b7 1 no answer" });
    const items = body.selected.items as Item[];
    expect(items[0]).toMatchObject({ time: "7:12 PM", name: "Maggie Ellison", status: { kind: "live" } });
    expect(items[1]!.status).toEqual({ kind: "next", text: "Up next" });
    expect(items.find((item) => item.kind === "retry")).toMatchObject({ name: "Lan Tran", note: "No answer at 6:05 PM" });
    expect(items.find((item) => item.kind === "task")).toMatchObject({ name: "Wren \u2192 Asha Pillai", status: { text: "On the way" } });
    expect(body.following.title).toBe("Friday, Dec 18");
    expect(body.following.items[0]).toMatchObject({ title: "Snow help for Maggie", time: "By 10 AM", line: "Suggested Theo, waiting for you to assign" });
    expect(body.rules[1].text).toBe("No answer: Porchlight tries again 2 hours later, up to 2 times.");
  });

  it("shows another day without a summary or an Up next mark", async () => {
    const { app } = await setup();
    const body = (await app.inject({ url: "/api/schedule?day=2026-12-21" })).json();
    expect(body.selected.title).toBe("Monday, Dec 21");
    expect(body.selected.finished).toBeNull();
    expect((body.selected.items as Item[]).every((item) => item.status === null)).toBe(true);
    expect((await app.inject({ url: "/api/schedule?day=monday" })).statusCode).toBe(400);
  });
});

describe("POST /api/schedule/calls", () => {
  it("books a one-off call for later and refuses a time that has passed", async () => {
    const { app } = await setup();
    const saved = await app.inject({ method: "POST", url: "/api/schedule/calls", payload: { residentId: "walt", at: "2026-12-20T10:30" } });
    expect(saved.statusCode).toBe(200);
    const sunday = (await app.inject({ url: "/api/schedule?day=2026-12-20" })).json();
    expect(sunday.selected.items).toContainEqual(expect.objectContaining({ time: "10:30 AM", name: "Walt Brennan" }));
    const past = await app.inject({ method: "POST", url: "/api/schedule/calls", payload: { residentId: "walt", at: "2026-12-17T09:00" } });
    expect(past.statusCode).toBe(400);
    const unknown = await app.inject({ method: "POST", url: "/api/schedule/calls", payload: { residentId: "nobody", at: "2026-12-20T10:30" } });
    expect(unknown.statusCode).toBe(404);
  });
});
