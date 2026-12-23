import { describe, expect, it } from "vitest";
import { readSettings, updateSettings } from "../db/settings.js";
import { seededDb } from "../testing/seeded-db.js";
import type { Forecast } from "../weather/forecast.js";
import { assessCare, refreshCareLevels } from "./levels.js";

const NOW = new Date("2026-12-18T00:14:00Z"); // Day 0, 7:14 PM in Toronto
const COLD: Forecast = { nowC: -6, minNext48hC: -11, coldestNight: "2026-12-18", summary: "light snow", source: "sample" };

describe("assessCare on the sample story", () => {
  const db = seededDb(NOW);
  const settings = readSettings(db);
  const level = (id: string) => assessCare(db, id, settings, NOW, COLD);

  it("puts Maggie at red from the risk heard on her call and the cold", () => {
    const maggie = level("maggie");
    expect(maggie).toMatchObject({ level: "red", points: 8 });
    expect(maggie.factors[0]).toMatchObject({ key: "riskHeard", points: 6, detail: "Icy porch steps, uses a cane outdoors, lives alone" });
  });

  it("puts Lan at yellow after one missed call", () => {
    const lan = level("lan");
    expect(lan).toMatchObject({ level: "yellow", points: 5 });
    expect(lan.factors.find((factor) => factor.key === "missedCalls")?.detail).toBe("No answer at 6:05 PM");
  });

  it("puts Raj at yellow for low mood on two calls", () => {
    expect(level("raj")).toMatchObject({ level: "yellow", points: 4 });
  });

  it("keeps everyone else green", () => {
    const others = (db.prepare("SELECT id FROM residents WHERE id NOT IN ('maggie', 'lan', 'raj')").all() as Array<{ id: string }>).map((row) =>
      level(row.id),
    );
    expect(others.every((assessment) => assessment.level === "green")).toBe(true);
  });

  it("drops the cold points when the forecast is above the limit", () => {
    expect(assessCare(db, "maggie", settings, NOW, { ...COLD, minNext48hC: -4 }).points).toBe(6);
  });
});

describe("refreshCareLevels", () => {
  it("stores levels with reasons and reports changes", () => {
    const db = seededDb(NOW);
    const changed = refreshCareLevels(db, readSettings(db), NOW, COLD);
    expect(changed.map((change) => change.residentId).sort()).toEqual(["lan", "maggie", "raj"]);
    const row = db.prepare("SELECT care_level, care_points, care_reasons FROM residents WHERE id = 'maggie'").get() as {
      care_level: string;
      care_points: number;
      care_reasons: string;
    };
    expect(row.care_level).toBe("red");
    expect(JSON.parse(row.care_reasons)).toHaveLength(2);
  });

  it("follows a changed setting", () => {
    const db = seededDb(NOW);
    const settings = updateSettings(db, { care: { ...readSettings(db).care, riskHeard: 2 } });
    expect(assessCare(db, "maggie", settings, NOW, COLD).level).toBe("yellow");
  });
});

describe("practice calls", () => {
  it("never change a resident's care level", () => {
    const db = seededDb(NOW);
    const settings = readSettings(db);
    const before = assessCare(db, "walt", settings, NOW, COLD);
    db.prepare("INSERT INTO calls (id, resident_id, channel, trigger, status, scheduled_for, started_at) VALUES ('c-sim', 'walt', 'simulator', 'manual', 'completed', ?, ?)").run(
      "2026-12-18T00:10:00Z",
      "2026-12-18T00:10:00Z",
    );
    db.prepare(
      "INSERT INTO call_summaries (call_id, resident_id, summary, risks, mood, verified, created_at) VALUES ('c-sim', 'walt', 'x', '[\"Icy steps\"]', 'low', 1, ?)",
    ).run("2026-12-18T00:11:00Z");
    db.prepare(
      "INSERT INTO needs (id, resident_id, call_id, type, description, urgency, window_end, status, created_at) VALUES ('n-sim', 'walt', 'c-sim', 'errand', 'x', 'normal', '2026-12-17T00:00:00Z', 'open', ?)",
    ).run("2026-12-18T00:11:00Z");
    expect(assessCare(db, "walt", settings, NOW, COLD)).toEqual(before);
  });
});
