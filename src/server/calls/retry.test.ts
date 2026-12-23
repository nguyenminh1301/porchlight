import { describe, expect, it } from "vitest";
import { readSettings } from "../db/settings.js";
import { seededDb } from "../testing/seeded-db.js";
import { createCall } from "./repository.js";
import { missedInARow, planRetry } from "./retry.js";

const NOW = new Date("2026-12-18T01:00:00Z");

describe("retry policy", () => {
  it("books a retry two hours later while retries remain", () => {
    const db = seededDb();
    expect(missedInARow(db, "lan")).toBe(1);
    const plan = planRetry(db, "lan", readSettings(db), NOW);
    expect(plan).toMatchObject({ kind: "retry", at: "2026-12-18T03:00:00.000Z" });
  });

  it("reports when the retries are used up", () => {
    const db = seededDb();
    for (const minutes of [10, 20]) {
      const id = createCall(db, { residentId: "lan", channel: "phone", trigger: "retry", status: "no_answer" });
      db.prepare("UPDATE calls SET started_at = ? WHERE id = ?").run(new Date(NOW.getTime() + minutes * 60_000).toISOString(), id);
    }
    expect(missedInARow(db, "lan")).toBe(3);
    expect(planRetry(db, "lan", readSettings(db), NOW)).toEqual({ kind: "exhausted", missed: 3 });
  });

  it("counts nothing after a completed call", () => {
    expect(missedInARow(seededDb(), "walt")).toBe(0);
  });
});
