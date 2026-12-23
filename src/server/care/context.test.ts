import { describe, expect, it } from "vitest";
import { readSettings } from "../db/settings.js";
import { seededDb } from "../testing/seeded-db.js";
import { getResidentContext } from "./context.js";

describe("resident context", () => {
  it("recalls the latest verified follow-up and facts", () => {
    const db = seededDb();
    const context = getResidentContext(db, "walt", readSettings(db));
    expect(context.recall.followUp).toBe("Ask about the Saturday hockey game");
    expect(context.recall.facts).toEqual(expect.arrayContaining(["Daughter visits on Sundays", "Likes hockey"]));
    expect(context.coordinatorFacts).toEqual(["Hard of hearing, speak clearly"]);
  });

  it("ignores summaries that failed verification", () => {
    const db = seededDb();
    db.prepare("UPDATE call_summaries SET verified = 0 WHERE resident_id = 'walt'").run();
    const context = getResidentContext(db, "walt", readSettings(db));
    expect(context.recall).toEqual({ followUp: null, facts: [], lastCallSummary: null });
  });

  it("lists open requests", () => {
    const db = seededDb();
    const context = getResidentContext(db, "maggie", readSettings(db));
    expect(context.openNeeds.map((need) => need.description)).toEqual(["Salt and shovel the porch steps"]);
  });
});
