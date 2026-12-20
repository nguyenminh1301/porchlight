import { describe, expect, it } from "vitest";
import { openDatabase } from "./database.js";
import { loadSampleData, readSampleFile } from "./seed.js";
import { readSettings } from "./settings.js";

const sample = readSampleFile(new URL("../../../seed/sample.json", import.meta.url).pathname);

function seeded(now = new Date("2026-12-20T15:00:00Z")) {
  const db = openDatabase(":memory:");
  const result = loadSampleData(db, sample, { now });
  return { db, ...result };
}

const count = (db: ReturnType<typeof openDatabase>, sql: string) => (db.prepare(sql).get() as { n: number }).n;

describe("sample data loader", () => {
  it("puts Day 0 on the most recent Thursday in the club's time zone", () => {
    expect(seeded(new Date("2026-12-20T15:00:00Z")).dayZero).toBe("2026-12-17");
    expect(seeded(new Date("2026-12-24T23:00:00Z")).dayZero).toBe("2026-12-24");
    // 01:00 UTC Friday is still Thursday evening in Toronto.
    expect(seeded(new Date("2026-12-25T01:00:00Z")).dayZero).toBe("2026-12-24");
  });

  it("loads the counts the designs show", () => {
    const { db } = seeded();
    expect(count(db, "SELECT count(*) n FROM residents")).toBe(24);
    expect(count(db, "SELECT count(*) n FROM residents WHERE lives_alone = 1")).toBe(19);
    expect(count(db, "SELECT count(*) n FROM volunteers")).toBe(14);
    expect(count(db, "SELECT count(*) n FROM needs WHERE status IN ('open','offered')")).toBe(3);
    expect(count(db, "SELECT count(*) n FROM needs WHERE status = 'done'")).toBe(24);
    const hours = db.prepare("SELECT sum(coalesce(hours,0) + coalesce(partner_hours,0)) h FROM assignments WHERE status = 'completed'").get() as { h: number };
    expect(hours.h).toBe(48.5);
  });

  it("finishes 18 of 24 calls on Day 0 with Maggie live and Walt up next", () => {
    const { db } = seeded();
    const day0 = (status: string) =>
      count(db, `SELECT count(*) n FROM calls WHERE status = '${status}' AND scheduled_for >= '2026-12-17T05:00:00Z' AND scheduled_for < '2026-12-18T05:00:00Z'`);
    expect(day0("completed")).toBe(18);
    expect(day0("in_progress")).toBe(1);
    const walt = db.prepare("SELECT scheduled_for FROM calls WHERE resident_id = 'walt' AND status = 'scheduled'").get() as { scheduled_for: string };
    expect(walt.scheduled_for).toBe("2026-12-18T00:30:00.000Z");
  });

  it("stores verified summaries with follow-ups for recall", () => {
    const { db } = seeded();
    const row = db.prepare("SELECT follow_ups, verified FROM call_summaries WHERE resident_id = 'walt' ORDER BY created_at DESC LIMIT 1").get() as {
      follow_ups: string;
      verified: number;
    };
    expect(JSON.parse(row.follow_ups)).toEqual(["Ask about the Saturday hockey game"]);
    expect(row.verified).toBe(1);
  });

  it("seeds default settings, including the risk-heard factor", () => {
    const { db } = seeded();
    expect(readSettings(db).care.riskHeard).toBe(6);
  });

  it("can be loaded again to reset the demo", () => {
    const { db } = seeded();
    loadSampleData(db, sample, { now: new Date("2026-12-20T15:00:00Z") });
    expect(count(db, "SELECT count(*) n FROM residents")).toBe(24);
  });
});
