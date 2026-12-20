import { z } from "zod";
import { json, type Database } from "../db/database.js";
import type { LlmGateway } from "../llm/gateway.js";
import type { TranscriptLine } from "../calls/repository.js";

const urgency = z.enum(["none", "low", "normal", "high", "urgent"]);
const mood = z.enum(["good", "fair", "low", "calm", "unknown"]);

/**
 * A list of short strings. Models sometimes send an object ({"hobby": "gardening"}) or a single string
 * instead of an array, so those are turned into a list rather than failing the whole summary.
 */
function textList(maxItems?: number) {
  return z.preprocess(
    (value) => {
      if (value === null || value === undefined) return [];
      if (typeof value === "string") return value.trim() ? [value] : [];
      if (Array.isArray(value)) return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item)));
      if (typeof value === "object") return Object.entries(value).map(([key, item]) => (typeof item === "string" ? `${key}: ${item}` : key));
      return value;
    },
    z
      .array(z.string())
      .transform((items) => items.map((item) => item.slice(0, 160)).filter(Boolean).slice(0, maxItems ?? items.length)),
  );
}

export const summarySchema = z.object({
  summary: z.string().min(1).transform((text) => text.slice(0, 600)),
  checkin: z.record(z.string(), z.string()).default({}),
  follow_ups: textList(3),
  facts: textList(5),
  risks: textList(3),
  needs_mentioned: textList(),
  mood: mood.default("unknown"),
  urgency: urgency.default("none"),
});
export type CallSummary = z.infer<typeof summarySchema>;

export const verificationSchema = z.object({
  unsupported: textList(),
  missed_needs: textList(),
  urgency: urgency.optional(),
  notes: z.string().default(""),
});
export type Verification = z.infer<typeof verificationSchema>;

const URGENCY_ORDER = ["none", "low", "normal", "high", "urgent"] as const;

function maxUrgency(a: CallSummary["urgency"], b: CallSummary["urgency"] | undefined): CallSummary["urgency"] {
  if (!b) return a;
  return URGENCY_ORDER.indexOf(b) > URGENCY_ORDER.indexOf(a) ? b : a;
}

function transcriptText(lines: TranscriptLine[]): string {
  return lines.map((line) => `${line.speaker === "agent" ? "Porchlight" : "Resident"}: ${line.text}`).join("\n");
}

function parseModelJson<T>(text: string, schema: z.ZodType<T>): T {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("The model reply had no JSON object");
  return schema.parse(JSON.parse(text.slice(start, end + 1)));
}

const SUMMARY_INSTRUCTIONS = `You summarize a phone check-in between Porchlight (a volunteer club's AI assistant) and an older resident.
Return one JSON object with these keys:
- summary: two or three plain sentences about what was said.
- checkin: object from topic (warmth, food, errands, social, mood) to a few words, only for topics actually discussed.
- follow_ups: up to 3 things to ask about next time, each grounded in something the resident said.
- facts: up to 5 stable details worth remembering (family, hobbies, routines). Leave out health details unless the resident asked us to remember them.
- risks: up to 3 safety risks the resident described (for example icy steps, a cold home, no food), or [].
- needs_mentioned: things the resident needs help with, in a few words each.
- mood: one of good, fair, low, calm, unknown.
- urgency: one of none, low, normal, high, urgent.
Use only what is in the transcript. Never guess.`;

const VERIFY_INSTRUCTIONS = `You check a call summary against the call transcript.
Return one JSON object with:
- unsupported: every follow_up, fact or risk from the summary (copied exactly) that the transcript does not support.
- missed_needs: needs the resident clearly asked for that appear neither in needs_mentioned nor in the created requests.
- urgency: the urgency the transcript supports (none, low, normal, high, urgent).
- notes: one sentence on anything a coordinator should know, or "".`;

export interface PostCallResult {
  summary: CallSummary;
  verification: Verification | null;
  verified: boolean;
}

/**
 * Summarizes a finished call, checks the summary with a second model pass and stores the result.
 * Only fields that survive the check are kept; a summary whose check failed is stored unverified
 * and is never used as memory.
 */
export async function runPostCall(db: Database, gateway: LlmGateway, callId: string): Promise<PostCallResult | null> {
  const call = db.prepare("SELECT resident_id, transcript FROM calls WHERE id = ?").get(callId) as
    | { resident_id: string; transcript: string }
    | undefined;
  if (!call) return null;
  const transcript = json.parse<TranscriptLine[]>(call.transcript, []);
  if (!transcript.some((line) => line.speaker === "resident")) return null;

  const created = db.prepare("SELECT description FROM needs WHERE call_id = ?").all(callId) as Array<{ description: string }>;
  const conversation = transcriptText(transcript);

  const draft = await gateway.complete("summary", {
    responseFormat: "json",
    messages: [
      { role: "system", content: SUMMARY_INSTRUCTIONS },
      { role: "user", content: conversation },
    ],
  });
  const summary = parseModelJson(draft.text, summarySchema);

  let verification: Verification | null = null;
  try {
    const check = await gateway.complete("verification", {
      responseFormat: "json",
      messages: [
        { role: "system", content: VERIFY_INSTRUCTIONS },
        {
          role: "user",
          content: `Transcript:\n${conversation}\n\nSummary:\n${JSON.stringify(summary)}\n\nRequests created during the call:\n${JSON.stringify(created.map((need) => need.description))}`,
        },
      ],
    });
    verification = parseModelJson(check.text, verificationSchema);
  } catch {
    verification = null;
  }

  const unsupported = new Set((verification?.unsupported ?? []).map((item) => item.trim().toLowerCase()));
  const keep = (items: string[]) => items.filter((item) => !unsupported.has(item.trim().toLowerCase()));
  const final: CallSummary = verification
    ? {
        ...summary,
        follow_ups: keep(summary.follow_ups),
        facts: keep(summary.facts),
        risks: keep(summary.risks),
        urgency: maxUrgency(summary.urgency, verification.urgency),
      }
    : summary;
  const notes = verification
    ? [verification.notes, ...verification.missed_needs.map((need) => `Possibly missed request: ${need}`)].filter(Boolean).join(" ")
    : "Verification did not run; not used as memory.";

  db.prepare(
    `INSERT INTO call_summaries (call_id, resident_id, summary, checkin, follow_ups, facts, risks, mood, urgency, verified, verifier_notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(call_id) DO UPDATE SET summary = excluded.summary, checkin = excluded.checkin, follow_ups = excluded.follow_ups,
       facts = excluded.facts, risks = excluded.risks, mood = excluded.mood, urgency = excluded.urgency, verified = excluded.verified,
       verifier_notes = excluded.verifier_notes`,
  ).run(
    callId, call.resident_id, final.summary, JSON.stringify(final.checkin), JSON.stringify(final.follow_ups), JSON.stringify(final.facts),
    JSON.stringify(final.risks), final.mood, final.urgency, verification ? 1 : 0, notes, new Date().toISOString(),
  );
  return { summary: final, verification, verified: verification !== null };
}
