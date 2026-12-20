import { describe, expect, it } from "vitest";
import { createCall } from "../calls/repository.js";
import { seededDb } from "../testing/seeded-db.js";
import { callToolbox, describeNow, localToIso } from "./toolbox.js";

const NOW = new Date("2026-12-18T00:20:00Z"); // Thursday 7:20 PM in Toronto

function setup() {
  const db = seededDb(NOW);
  const callId = createCall(db, { residentId: "raj", channel: "simulator", trigger: "manual", status: "in_progress" });
  const tools = callToolbox({ db, callId, residentId: "raj", timezone: "America/Toronto", now: () => NOW });
  return { db, callId, tools };
}

describe("call tools", () => {
  it("converts local times in the club's zone", () => {
    expect(localToIso("2026-12-18 10:00", "America/Toronto")).toBe("2026-12-18T15:00:00.000Z");
    expect(describeNow(NOW, "America/Toronto")).toBe("Thursday 2026-12-17 19:20");
  });

  it("records a check-in answer and refuses unknown topics", async () => {
    const { db, callId, tools } = setup();
    expect((await tools.execute("log_checkin", JSON.stringify({ slot: "food", value: "low on milk" }))).result).toBe("Saved food.");
    expect((await tools.execute("log_checkin", JSON.stringify({ slot: "lottery", value: "won" }))).result).toMatch(/Not saved/);
    const rows = db.prepare("SELECT slot, value FROM call_checkins WHERE call_id = ?").all(callId);
    expect(rows).toEqual([{ slot: "food", value: "low on milk" }]);
  });

  it("creates an open need tied to the call", async () => {
    const { db, callId, tools } = setup();
    const outcome = await tools.execute(
      "create_need",
      JSON.stringify({ type: "groceries", description: "Milk, bread and fruit", urgency: "normal", window_end: "2026-12-18 18:00" }),
    );
    expect(outcome.result).toMatch(/Request saved/);
    const need = db.prepare("SELECT type, status, window_end FROM needs WHERE call_id = ?").get(callId);
    expect(need).toEqual({ type: "groceries", status: "open", window_end: "2026-12-18T23:00:00.000Z" });
  });

  it("counts a grocery request as the food check-in, once", async () => {
    const { db, callId, tools } = setup();
    const outcome = await tools.execute("create_need", JSON.stringify({ type: "groceries", description: "Milk and bread", urgency: "normal" }));
    expect(outcome.checkin).toEqual({ slot: "food", value: "asked for help: Milk and bread" });
    const again = await tools.execute("create_need", JSON.stringify({ type: "meal", description: "A hot meal", urgency: "normal" }));
    expect(again.checkin).toBeUndefined();
    expect(db.prepare("SELECT slot FROM call_checkins WHERE call_id = ?").all(callId)).toEqual([{ slot: "food" }]);
  });

  it("reports an emergency so the session can play the fixed script", async () => {
    const { tools } = setup();
    expect(await tools.execute("report_emergency", JSON.stringify({ what: "a fall" }))).toEqual({ result: "Emergency script playing.", emergency: "a fall" });
    expect(tools.definitions.map((tool) => tool.name)).toContain("report_emergency");
  });

  it("marks the call as alerted when the coordinator is told", async () => {
    const { tools } = setup();
    expect((await tools.execute("escalate_urgent", JSON.stringify({ reason: "No heat at all" }))).alerted).toBe(true);
  });

  it("schedules a callback in the future only", async () => {
    const { db, tools } = setup();
    expect((await tools.execute("schedule_callback", JSON.stringify({ when: "2026-12-17 10:00" }))).result).toMatch(/passed/);
    expect((await tools.execute("schedule_callback", JSON.stringify({ when: "2026-12-18 11:00" }))).result).toBe("Callback scheduled.");
    const row = db.prepare("SELECT scheduled_for FROM calls WHERE resident_id = 'raj' AND trigger = 'callback'").get();
    expect(row).toEqual({ scheduled_for: "2026-12-18T16:00:00.000Z" });
  });

  it("ends the call with the given reason", async () => {
    const { tools } = setup();
    expect(await tools.execute("end_call", JSON.stringify({ reason: "callback" }))).toEqual({ result: "Call ending.", endReason: "callback" });
  });
});
