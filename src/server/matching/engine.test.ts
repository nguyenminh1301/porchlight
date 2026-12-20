import { describe, expect, it } from "vitest";
import { readSettings } from "../db/settings.js";
import { seededDb } from "../testing/seeded-db.js";
import { distanceMiles, freeDuring, rankCandidates } from "./engine.js";

const NOW = new Date("2026-12-18T00:20:00Z"); // Thu Dec 17, 7:20 PM in Toronto

function addNeed(db: ReturnType<typeof seededDb>, id: string, resident: string, type: string, windowEnd: string, pair = 0) {
  db.prepare(
    `INSERT INTO needs (id, resident_id, type, description, urgency, window_end, status, needs_pair, created_at)
     VALUES (?, ?, ?, 'Test need', 'normal', ?, 'open', ?, ?)`,
  ).run(id, resident, type, windowEnd, pair, NOW.toISOString());
}

describe("distanceMiles", () => {
  it("measures a known distance", () => {
    expect(distanceMiles({ lat: 44.2312, lng: -76.486 }, { lat: 44.2457, lng: -76.486 })).toBeCloseTo(1.0, 1);
  });
});

describe("freeDuring", () => {
  const windows = [{ day: "fri" as const, from: "15:00", to: "21:00" }];
  it("finds an overlapping window", () => {
    expect(freeDuring(windows, new Date("2026-12-18T19:00:00Z"), new Date("2026-12-18T23:00:00Z"), "America/Toronto")).toEqual(windows[0]);
  });
  it("rejects a window that ends before the free time starts", () => {
    expect(freeDuring(windows, new Date("2026-12-18T19:00:00Z"), new Date("2026-12-18T20:00:00Z"), "America/Toronto")).toBeNull();
  });
});

describe("rankCandidates", () => {
  it("finds no driver for Lan's Friday 2 PM ride, as the sample data says", () => {
    const db = seededDb();
    expect(rankCandidates(db, "n-lan-ride", readSettings(db), NOW)).toEqual([]);
  });

  it("skips the volunteer already asked and explains each pick", () => {
    const db = seededDb();
    const ranked = rankCandidates(db, "n-raj-groceries", readSettings(db), NOW);
    expect(ranked.map((candidate) => candidate.volunteerId)).not.toContain("ama");
    expect(ranked[0]?.reasons[0]).toMatch(/mi away$/);
    expect(ranked[0]?.reasons[1]).toMatch(/^Free Thu until/);
  });

  it("prefers the student who has helped the resident before", () => {
    const db = seededDb();
    addNeed(db, "n-walt-batteries", "walt", "errand", "2026-12-18T03:00:00Z");
    const [top] = rankCandidates(db, "n-walt-batteries", readSettings(db), NOW);
    expect(top?.volunteerId).toBe("sam");
    expect(top?.reasons).toContain("Has helped Walt before");
  });

  it("leaves out students who are busy or have no matching skill", () => {
    const db = seededDb();
    addNeed(db, "n-test-meal", "walt", "meal", "2026-12-18T03:00:00Z");
    const ids = rankCandidates(db, "n-test-meal", readSettings(db), NOW).map((candidate) => candidate.volunteerId);
    expect(ids).not.toContain("wren"); // busy bringing soup to Asha
    expect(ids).not.toContain("diego"); // snow and rides only
  });
});
