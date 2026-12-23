import type { Database } from "../db/database.js";
import type { Settings } from "../db/settings.js";
import { createCall } from "./repository.js";

/** Unanswered calls in a row since the resident's last completed call. */
export function missedInARow(db: Database, residentId: string): number {
  const rows = db
    .prepare(
      `SELECT status FROM calls WHERE resident_id = ? AND status IN ('completed', 'no_answer', 'voicemail')
       ORDER BY coalesce(started_at, scheduled_for) DESC`,
    )
    .all(residentId) as Array<{ status: string }>;
  let count = 0;
  for (const row of rows) {
    if (row.status === "completed") break;
    count += 1;
  }
  return count;
}

/**
 * After an unanswered call, books a retry, or reports that the retries are used up so the
 * coordinator can be alerted.
 */
export function planRetry(
  db: Database,
  residentId: string,
  settings: Settings,
  now: Date,
): { kind: "retry"; callId: string; at: string } | { kind: "exhausted"; missed: number } {
  const missed = missedInARow(db, residentId);
  if (missed > settings.retry.maxRetries) return { kind: "exhausted", missed };
  const at = new Date(now.getTime() + settings.retry.delayMinutes * 60 * 1000).toISOString();
  const callId = createCall(db, { residentId, channel: "phone", trigger: "retry", status: "scheduled", scheduledFor: at });
  return { kind: "retry", callId, at };
}
