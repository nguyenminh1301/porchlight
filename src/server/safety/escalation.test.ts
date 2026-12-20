import { describe, expect, it } from "vitest";
import { createSmsSender, LogOnlySmsSender } from "../sms/sender.js";
import { silentLogger } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";
import { escalate } from "./escalation.js";

describe("escalate", () => {
  it("creates an alert and records the message for the coordinator", async () => {
    const db = seededDb();
    const sms = new LogOnlySmsSender();
    const id = await escalate({ db, sms, logger: silentLogger }, { residentId: "maggie", callId: null, kind: "emergency", message: 'Said "I fell".' });
    expect(db.prepare("SELECT kind, acknowledged_at FROM alerts WHERE id = ?").get(id)).toEqual({ kind: "emergency", acknowledged_at: null });
    expect(sms.sent).toEqual([{ to: "(613) 555-0190", body: 'Porchlight EMERGENCY: Maggie (14 Alder Lane). Said "I fell".' }]);
  });

  it("keeps the alert when the text fails", async () => {
    const db = seededDb();
    const failing = { send: async () => Promise.reject(new Error("down")) };
    const id = await escalate({ db, sms: failing, logger: silentLogger }, { residentId: "raj", callId: null, kind: "urgent", message: "No heat." });
    expect(db.prepare("SELECT count(*) n FROM alerts WHERE id = ?").get(id)).toEqual({ n: 1 });
  });
});

describe("SMS sender", () => {
  it("never sends a real text", () => {
    expect(createSmsSender()).toBeInstanceOf(LogOnlySmsSender);
  });
});
