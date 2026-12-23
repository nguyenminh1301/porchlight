import { describe, expect, it } from "vitest";
import { createCall, markCallFinished } from "../calls/repository.js";
import { LlmGateway } from "../llm/gateway.js";
import { FakeProvider, silentLogger, text } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";
import { runPostCall, summarySchema } from "./pipeline.js";

function finishedCall() {
  const db = seededDb();
  const callId = createCall(db, { residentId: "walt", channel: "simulator", trigger: "manual", status: "in_progress" });
  markCallFinished(db, callId, {
    status: "completed",
    endReason: "done",
    transcript: [
      { at: "x", speaker: "agent", text: "How was the hockey game?" },
      { at: "x", speaker: "resident", text: "We won! My grandson Leo came over to watch it with me." },
    ],
  });
  return { db, callId };
}

const draft = {
  summary: "Walt enjoyed the hockey game with his grandson Leo.",
  checkin: { social: "watched the game with grandson" },
  follow_ups: ["Ask how Leo is doing"],
  facts: ["Grandson Leo watches hockey with him", "Owns a boat"],
  risks: [],
  needs_mentioned: [],
  mood: "good",
  urgency: "none",
};

function gatewayWith(...replies: string[]) {
  const provider = new FakeProvider("gemini", replies.map((reply) => ({ events: [text(reply)] })));
  return new LlmGateway({ conversation: [provider], summary: [provider], verification: [provider] }, 1000, silentLogger);
}

describe("post-call pipeline", () => {
  it("keeps only the fields the check supports", async () => {
    const { db, callId } = finishedCall();
    const gateway = gatewayWith(JSON.stringify(draft), JSON.stringify({ unsupported: ["Owns a boat"], missed_needs: [], urgency: "none", notes: "" }));
    const result = await runPostCall(db, gateway, callId);
    expect(result?.verified).toBe(true);
    const row = db.prepare("SELECT facts, follow_ups, verified FROM call_summaries WHERE call_id = ?").get(callId) as {
      facts: string;
      follow_ups: string;
      verified: number;
    };
    expect(JSON.parse(row.facts)).toEqual(["Grandson Leo watches hockey with him"]);
    expect(JSON.parse(row.follow_ups)).toEqual(["Ask how Leo is doing"]);
    expect(row.verified).toBe(1);
  });

  it("stores an unverified summary when the check fails, so it is never recalled", async () => {
    const { db, callId } = finishedCall();
    const gateway = gatewayWith(JSON.stringify(draft), "not json at all");
    const result = await runPostCall(db, gateway, callId);
    expect(result?.verified).toBe(false);
    const row = db.prepare("SELECT verified FROM call_summaries WHERE call_id = ?").get(callId);
    expect(row).toEqual({ verified: 0 });
  });

  it("raises urgency when the check hears more than the draft did", async () => {
    const { db, callId } = finishedCall();
    const gateway = gatewayWith(JSON.stringify(draft), JSON.stringify({ unsupported: [], urgency: "high" }));
    expect((await runPostCall(db, gateway, callId))?.summary.urgency).toBe("high");
  });

  it("skips calls where the resident never spoke", async () => {
    const db = seededDb();
    const callId = createCall(db, { residentId: "lan", channel: "phone", trigger: "manual", status: "in_progress" });
    markCallFinished(db, callId, { status: "no_answer", endReason: null, transcript: [{ at: "x", speaker: "agent", text: "Hello?" }] });
    expect(await runPostCall(db, gatewayWith(), callId)).toBeNull();
  });

  it("accepts lists sent as an object or a single line, as the model sometimes does", () => {
    const parsed = summarySchema.parse({
      summary: "Walt said he fell.",
      facts: { hobby: "watches hockey", family: "daughter in Ottawa" },
      risks: "fell at home",
      follow_ups: null,
    });
    expect(parsed.facts).toEqual(["hobby: watches hockey", "family: daughter in Ottawa"]);
    expect(parsed.risks).toEqual(["fell at home"]);
    expect(parsed.follow_ups).toEqual([]);
    expect(parsed.needs_mentioned).toEqual([]);
  });
});
