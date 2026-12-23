import { json, type Database } from "../db/database.js";
import type { TranscriptLine } from "./repository.js";

export interface CurrentCall {
  id: string;
  residentId: string;
  startedAt: string;
  /** True for a call from the demo data rather than one Porchlight is on right now. */
  sample: boolean;
  /** For a sample call, how long it had run at its last line, so its clock does not keep counting. */
  frozenSeconds: number | null;
}

/**
 * The phone call to show as live. A call Porchlight is actually on comes first; otherwise the demo
 * data's call in progress is shown, marked as a sample with its clock stopped.
 */
export function currentPhoneCall(db: Database, isRunning: (callId: string) => boolean): CurrentCall | undefined {
  const rows = db
    .prepare("SELECT id, resident_id, started_at, transcript FROM calls WHERE status = 'in_progress' AND channel = 'phone' ORDER BY started_at DESC")
    .all() as Array<{ id: string; resident_id: string; started_at: string; transcript: string }>;
  const running = rows.find((row) => isRunning(row.id));
  if (running) return { id: running.id, residentId: running.resident_id, startedAt: running.started_at, sample: false, frozenSeconds: null };
  const row = rows[0];
  if (!row) return undefined;
  const lines = json.parse<TranscriptLine[]>(row.transcript, []);
  const lastAt = lines.reduce((latest, line) => Math.max(latest, Date.parse(line.at)), Date.parse(row.started_at));
  // A little past the last line, as if the call were still going when the page was opened.
  const frozenSeconds = Math.max(0, Math.round((lastAt - Date.parse(row.started_at)) / 1000) + 5);
  return { id: row.id, residentId: row.resident_id, startedAt: row.started_at, sample: true, frozenSeconds };
}
