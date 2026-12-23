import { describe, expect, it } from "vitest";
import { LogOnlySmsSender } from "../sms/sender.js";
import { silentLogger } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";
import { expireStaleOffers, offerNeed, previewMatch } from "./offers.js";

const NOW = new Date("2026-12-18T00:20:00Z");

function setup(nowValue = NOW) {
  const db = seededDb();
  const sms = new LogOnlySmsSender();
  let now = nowValue;
  const deps = { db, sms, logger: silentLogger, now: () => now };
  const advance = (minutes: number) => {
    now = new Date(now.getTime() + minutes * 60_000);
  };
  db.prepare(
    `INSERT INTO needs (id, resident_id, type, description, urgency, window_end, status, needs_pair, created_at)
     VALUES ('n-walt', 'walt', 'errand', 'Pick up AA batteries', 'normal', '2026-12-18T03:00:00Z', 'open', 0, ?)`,
  ).run(NOW.toISOString());
  const phoneOf = (id: string) => (db.prepare("SELECT phone FROM volunteers WHERE id = ?").get(id) as { phone: string }).phone;
  const need = () => db.prepare("SELECT status, match_note FROM needs WHERE id = 'n-walt'").get() as { status: string; match_note: string | null };
  const assignments = () =>
    db.prepare("SELECT volunteer_id, status, hours FROM assignments WHERE need_id = 'n-walt' ORDER BY offered_at, rowid").all() as Array<{
      volunteer_id: string;
      status: string;
      hours: number | null;
    }>;
  return { db, sms, deps, advance, phoneOf, need, assignments };
}

describe("offerNeed", () => {
  it("offers the need to the top match and records the offer", async () => {
    const { deps, sms, need, assignments, phoneOf } = setup();
    const result = await offerNeed(deps, "n-walt");
    expect(result).toMatchObject({ offered: true, volunteerId: "sam" });
    expect(need().status).toBe("offered");
    expect(need().match_note).toMatch(/^Offered to Sam Okafor: /);
    expect(assignments()).toEqual([{ volunteer_id: "sam", status: "offered", hours: null }]);
    expect(sms.sent).toEqual([{ to: phoneOf("sam"), body: expect.stringMatching(/^Porchlight: can you help Walt on Maple Street by Thu 10 PM\? Pick up AA batteries\.$/) }]);
  });

  it("leaves the need open with a note when no one is free", async () => {
    const { db, deps, sms } = setup();
    expect(await offerNeed(deps, "n-lan-ride")).toEqual({ offered: false, reason: "no_one_free" });
    expect(db.prepare("SELECT status, match_note FROM needs WHERE id = 'n-lan-ride'").get()).toEqual({
      status: "open",
      match_note: "No student is free by Fri 3 PM. Assign someone by hand.",
    });
    expect(sms.sent).toEqual([]);
  });

  it("sends two students to a home visit", async () => {
    const { db, deps } = setup();
    db.prepare(
      `INSERT INTO needs (id, resident_id, type, description, urgency, window_end, status, needs_pair, created_at)
       VALUES ('n-visit', 'walt', 'visit', 'Sit with Walt for an hour', 'normal', '2026-12-18T03:00:00Z', 'open', 1, ?)`,
    ).run(NOW.toISOString());
    const result = await offerNeed(deps, "n-visit");
    expect(result.offered && result.partnerId).toBeTruthy();
    expect(db.prepare("SELECT partner_id FROM assignments WHERE need_id = 'n-visit'").get()).toEqual({ partner_id: result.offered ? result.partnerId : null });
  });

  it("does nothing for a need that is not open", async () => {
    const { deps } = setup();
    expect(await offerNeed(deps, "n-asha-soup")).toEqual({ offered: false, reason: "not_open" });
  });
});

describe("expireStaleOffers", () => {
  it("moves an unanswered offer on after the timeout", async () => {
    const { deps, advance, assignments } = setup();
    await offerNeed(deps, "n-walt");
    advance(10);
    expect(await expireStaleOffers(deps)).toBe(0);
    advance(11);
    expect(await expireStaleOffers(deps)).toBe(1);
    const rows = assignments();
    expect(rows[0]).toMatchObject({ volunteer_id: "sam", status: "expired" });
    expect(rows[1]).toMatchObject({ status: "offered" });
  });
});

describe("expireStaleOffers with the sample story", () => {
  it("leaves the sample's offers alone", async () => {
    const { deps, advance, db } = setup();
    advance(24 * 60);
    expect(await expireStaleOffers(deps)).toBe(0);
    expect(db.prepare("SELECT status FROM needs WHERE id = 'n-maggie-steps'").get()).toEqual({ status: "offered" });
  });
});

describe("previewMatch", () => {
  it("names the pick without offering", () => {
    const { db } = setup();
    expect(previewMatch(db, "n-walt", NOW)).toMatchObject({ name: "Sam Okafor", partner: null });
    expect(db.prepare("SELECT count(*) AS n FROM assignments WHERE need_id = 'n-walt'").get()).toEqual({ n: 0 });
  });
});
