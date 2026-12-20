import { randomUUID } from "node:crypto";
import type { Database } from "../db/database.js";
import type { SmsSender } from "../sms/sender.js";

export type AlertKind = "emergency" | "urgent" | "missed_calls";

export interface EscalationLogger {
  error(details: Record<string, unknown>, message: string): void;
}

/** Creates a coordinator alert and texts the coordinator. A failed text never loses the alert. */
export async function escalate(
  deps: { db: Database; sms: SmsSender; logger: EscalationLogger; now?: () => Date },
  input: { residentId: string; callId: string | null; kind: AlertKind; message: string },
): Promise<string> {
  const { db, sms, logger, now = () => new Date() } = deps;
  const id = `al-${randomUUID()}`;
  db.prepare("INSERT INTO alerts (id, resident_id, call_id, kind, message, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    id,
    input.residentId,
    input.callId,
    input.kind,
    input.message,
    now().toISOString(),
  );
  const row = db
    .prepare("SELECT r.preferred_name, r.address, c.coordinator_phone FROM residents r JOIN clubs c ON c.id = r.club_id WHERE r.id = ?")
    .get(input.residentId) as { preferred_name: string; address: string; coordinator_phone: string } | undefined;
  if (!row) return id;
  const label = input.kind === "emergency" ? "EMERGENCY" : input.kind === "urgent" ? "Urgent" : "Missed calls";
  const body = `Porchlight ${label}: ${row.preferred_name} (${row.address}). ${input.message}`.slice(0, 320);
  try {
    await sms.send(row.coordinator_phone, body);
    db.prepare("INSERT INTO sms_log (volunteer_id, assignment_id, direction, body, created_at) VALUES (NULL, NULL, 'out', ?, ?)").run(
      body,
      now().toISOString(),
    );
  } catch (error) {
    logger.error({ alertId: id, error: String(error) }, "coordinator text failed");
  }
  return id;
}
