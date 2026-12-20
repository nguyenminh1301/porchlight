import { randomUUID } from "node:crypto";
import type { Database } from "../db/database.js";
import type { ChatMessage } from "../llm/types.js";

export type CallChannel = "phone" | "simulator";
export type CallTrigger = "scheduled" | "manual" | "weather" | "callback" | "retry";
export type CallStatus = "scheduled" | "dialing" | "in_progress" | "completed" | "no_answer" | "failed" | "voicemail";

export interface TranscriptLine {
  at: string;
  speaker: "agent" | "resident" | "tool" | "event";
  text: string;
  /** Events only: the icon and tone shown in the transcript. */
  icon?: string;
  tone?: "red" | "pine";
}

export function createCall(
  db: Database,
  input: { residentId: string; channel: CallChannel; trigger: CallTrigger; status: CallStatus; scheduledFor?: string },
): string {
  const id = `c-${randomUUID()}`;
  db.prepare("INSERT INTO calls (id, resident_id, channel, trigger, status, scheduled_for) VALUES (?, ?, ?, ?, ?, ?)").run(
    id,
    input.residentId,
    input.channel,
    input.trigger,
    input.status,
    input.scheduledFor ?? new Date().toISOString(),
  );
  return id;
}

export function getCall(db: Database, callId: string): { id: string; resident_id: string; status: CallStatus; started_at: string | null } | undefined {
  return db.prepare("SELECT id, resident_id, status, started_at FROM calls WHERE id = ?").get(callId) as
    | { id: string; resident_id: string; status: CallStatus; started_at: string | null }
    | undefined;
}

export function markCallStarted(db: Database, callId: string, providerSid: string | null, now = new Date()): void {
  db.prepare("UPDATE calls SET status = 'in_progress', started_at = coalesce(started_at, ?), provider_sid = coalesce(?, provider_sid) WHERE id = ?").run(
    now.toISOString(),
    providerSid,
    callId,
  );
}

export function markCallFinished(
  db: Database,
  callId: string,
  input: { status: CallStatus; endReason: string | null; transcript: TranscriptLine[] },
  now = new Date(),
): void {
  const call = getCall(db, callId);
  const started = call?.started_at ? Date.parse(call.started_at) : now.getTime();
  db.prepare("UPDATE calls SET status = ?, ended_at = ?, duration_s = ?, end_reason = ?, transcript = ? WHERE id = ?").run(
    input.status,
    now.toISOString(),
    Math.max(0, Math.round((now.getTime() - started) / 1000)),
    input.endReason,
    JSON.stringify(input.transcript),
    callId,
  );
}

export function setCallProviderSid(db: Database, callId: string, providerSid: string): void {
  db.prepare("UPDATE calls SET provider_sid = ? WHERE id = ?").run(providerSid, callId);
}

/** The spoken part of a conversation, for storage and the post-call summary. */
export function transcriptFromHistory(history: ChatMessage[], startedAt: Date): TranscriptLine[] {
  const at = startedAt.toISOString();
  return history.flatMap((message): TranscriptLine[] => {
    if (message.role === "assistant" && message.content) return [{ at, speaker: "agent", text: message.content }];
    if (message.role === "user") return [{ at, speaker: "resident", text: message.content }];
    return [];
  });
}

/** SQL condition for needs that did not come from a practice call in the simulator (alias the table as needs or n). */
export const REAL_NEED = "NOT EXISTS (SELECT 1 FROM calls practice WHERE practice.id = call_id AND practice.channel = 'simulator')";
