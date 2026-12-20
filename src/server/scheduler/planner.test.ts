import { describe, expect, it } from "vitest";
import { refreshCareLevels } from "../care/levels.js";
import { readSettings, updateSettings } from "../db/settings.js";
import { localParts } from "../db/time.js";
import { seededDb } from "../testing/seeded-db.js";
import type { Forecast } from "../weather/forecast.js";
import { callQueue, planColdSnapCalls, planRegularCalls } from "./planner.js";

const NOW = new Date("2026-12-18T00:14:00Z"); // Thu Dec 17, 7:14 PM in Toronto
const ZONE = "America/Toronto";
const COLD: Forecast = { nowC: -6, minNext48hC: -11, coldestNight: "2026-12-18", summary: "light snow", source: "sample" };

function setup() {
  const db = seededDb(NOW);
  refreshCareLevels(db, readSettings(db), NOW, COLD);
  return db;
}

describe("planColdSnapCalls", () => {
  it("books Saturday calls for Maggie, Lan, Raj and Agnes after the cold Friday night", () => {
    const db = setup();
    const booked = planColdSnapCalls(db, readSettings(db), COLD, NOW);
    expect(booked.sort()).toEqual(["agnes", "lan", "maggie", "raj"]);
    const maggie = db.prepare("SELECT scheduled_for FROM calls WHERE resident_id = 'maggie' AND trigger = 'weather'").get() as { scheduled_for: string };
    expect(localParts(new Date(maggie.scheduled_for), ZONE)).toMatchObject({ weekday: "sat", hour: 19, minute: 0 });
    expect(planColdSnapCalls(db, readSettings(db), COLD, NOW)).toEqual([]);
  });

  it("books nothing when the forecast stays above the cold limit", () => {
    const db = setup();
    expect(planColdSnapCalls(db, readSettings(db), { ...COLD, minNext48hC: -5 }, NOW)).toEqual([]);
  });
});

describe("planRegularCalls", () => {
  it("books each resident's next calls once", () => {
    const db = setup();
    const first = planRegularCalls(db, NOW);
    expect(first).toBeGreaterThanOrEqual(20);
    expect(planRegularCalls(db, NOW)).toBe(0);
    const walt = db.prepare("SELECT count(*) AS n FROM calls WHERE resident_id = 'walt' AND scheduled_for >= ? AND scheduled_for < ?").get(
      "2026-12-17T05:00:00Z",
      "2026-12-18T05:00:00Z",
    ) as { n: number };
    expect(walt.n).toBe(1); // tonight's call already existed
  });
});

describe("callQueue", () => {
  it("goes by time normally, and puts closer-contact residents first in a cold snap", () => {
    const db = setup();
    const settings = readSettings(db);
    const warm = callQueue(db, settings, { ...COLD, minNext48hC: -5 }, NOW, ZONE).map((call) => call.residentId);
    expect(warm).toEqual(["walt", "gloria", "lan", "ed", "nell"]);
    const cold = callQueue(db, settings, COLD, NOW, ZONE);
    expect(cold.map((call) => call.residentId)).toEqual(["lan", "walt", "gloria", "ed", "nell"]);
    expect(cold[0]).toMatchObject({ careLevel: "yellow", movedUp: true });
  });

  it("reorders when the cold limit is changed to sit above the forecast", () => {
    const db = setup();
    const mild = { ...COLD, minNext48hC: -8 };
    expect(callQueue(db, readSettings(db), mild, NOW, ZONE)[0]?.residentId).toBe("walt");
    const settings = updateSettings(db, { weather: { ...readSettings(db).weather, coldLimitC: -6 } });
    refreshCareLevels(db, settings, NOW, mild);
    expect(callQueue(db, settings, mild, NOW, ZONE)[0]?.residentId).toBe("lan");
  });
});
