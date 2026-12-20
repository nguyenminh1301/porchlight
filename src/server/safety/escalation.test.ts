import { describe, expect, it } from "vitest";
import { loadConfig } from "../config.js";
import { createSmsSender, LogOnlySmsSender, TwilioSmsSender } from "../sms/sender.js";
import { silentLogger } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";
import { escalate } from "./escalation.js";

describe("escalate", () => {
  it("creates an alert and texts the coordinator", async () => {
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
  it("never sends real texts without a demo redirect number", () => {
    const env = { TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_PHONE_NUMBER: "+15550100000" };
    expect(createSmsSender(loadConfig(env))).toBeInstanceOf(LogOnlySmsSender);
    expect(createSmsSender(loadConfig({ ...env, DEMO_SMS_TO: "+15550100009" }))).toBeInstanceOf(TwilioSmsSender);
  });

  it("sends every text to the redirect number", async () => {
    let body = "";
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = String(init.body);
      return new Response(JSON.stringify({ sid: "SM1" }), { status: 201 });
    }) as unknown as typeof fetch;
    const sender = new TwilioSmsSender({ accountSid: "AC1", authToken: "t", from: "+15550100000", redirectTo: "+15550100009", fetchImpl });
    expect(await sender.send("(613) 555-0190", "Hi")).toEqual({ sent: true, sid: "SM1", to: "+15550100009" });
    expect(new URLSearchParams(body).get("To")).toBe("+15550100009");
  });
});
