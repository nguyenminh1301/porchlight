import { randomUUID } from "node:crypto";
import { transaction, type Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { localParts } from "../db/time.js";
import type { SmsSender } from "../sms/sender.js";
import { rankCandidates } from "./engine.js";

export interface OfferLogger {
  error(details: Record<string, unknown>, message: string): void;
}

export interface OfferDeps {
  db: Database;
  sms: SmsSender;
  logger: OfferLogger;
  now?: () => Date;
}

export type OfferResult =
  | { offered: true; assignmentId: string; volunteerId: string; partnerId: string | null }
  | { offered: false; reason: "not_found" | "not_open" | "no_one_free" };

interface NeedSummary {
  id: string;
  status: string;
  description: string;
  window_end: string | null;
  needs_pair: number;
  preferred_name: string;
  address: string;
  area_label: string;
  timezone: string;
}

function needSummary(db: Database, needId: string): NeedSummary | undefined {
  return db
    .prepare(
      `SELECT n.id, n.status, n.description, n.window_end, n.needs_pair, r.preferred_name, r.address, r.area_label, c.timezone
       FROM needs n JOIN residents r ON r.id = n.resident_id JOIN clubs c ON c.id = r.club_id WHERE n.id = ?`,
    )
    .get(needId) as NeedSummary | undefined;
}

function byWhen(iso: string | null, timeZone: string): string {
  if (!iso) return "today";
  const parts = localParts(new Date(iso), timeZone);
  const day = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" }[parts.weekday];
  const hour = ((parts.hour + 11) % 12) + 1;
  const minute = parts.minute ? `:${String(parts.minute).padStart(2, "0")}` : "";
  return `by ${day} ${hour}${minute} ${parts.hour < 12 ? "AM" : "PM"}`;
}

async function text(deps: OfferDeps, input: { volunteerId: string | null; assignmentId: string | null; to: string; body: string }): Promise<void> {
  const { db, sms, logger, now = () => new Date() } = deps;
  try {
    await sms.send(input.to, input.body);
  } catch (error) {
    logger.error({ assignmentId: input.assignmentId, error: String(error) }, "volunteer text failed");
  }
  db.prepare("INSERT INTO sms_log (volunteer_id, assignment_id, direction, body, created_at) VALUES (?, ?, 'out', ?, ?)").run(
    input.volunteerId,
    input.assignmentId,
    input.body,
    now().toISOString(),
  );
}

/**
 * Offers an open need to the best free volunteer (with a partner for home visits); the coordinator
 * confirms it from the dashboard.
 * Leaves the need open with a note for the coordinator when no one is free.
 */
export async function offerNeed(deps: OfferDeps, needId: string): Promise<OfferResult> {
  const { db, now = () => new Date() } = deps;
  const need = needSummary(db, needId);
  if (!need) return { offered: false, reason: "not_found" };
  if (need.status !== "open") return { offered: false, reason: "not_open" };

  const settings = readSettings(db);
  const ranked = rankCandidates(db, needId, settings, now());
  const lead = ranked[0];
  if (!lead) {
    db.prepare("UPDATE needs SET match_note = ? WHERE id = ?").run(`No student is free ${byWhen(need.window_end, need.timezone)}. Assign someone by hand.`, needId);
    return { offered: false, reason: "no_one_free" };
  }
  const partner = need.needs_pair === 1 ? (ranked[1] ?? null) : null;

  const assignmentId = `a-${randomUUID()}`;
  transaction(db, () => {
    db.prepare(
      `INSERT INTO assignments (id, need_id, volunteer_id, partner_id, status, score, reasons, offered_at)
       VALUES (?, ?, ?, ?, 'offered', ?, ?, ?)`,
    ).run(assignmentId, needId, lead.volunteerId, partner?.volunteerId ?? null, lead.score, JSON.stringify(lead.reasons), now().toISOString());
    db.prepare("UPDATE needs SET status = 'offered', match_note = ? WHERE id = ?").run(
      `Offered to ${lead.name}${partner ? ` with ${partner.name}` : ""}: ${lead.reasons.join(", ")}`,
      needId,
    );
  });

  const phone = (db.prepare("SELECT phone FROM volunteers WHERE id = ?").get(lead.volunteerId) as { phone: string }).phone;
  const pairLine = partner ? ` You'd go with ${partner.name.split(" ")[0]}.` : "";
  await text(deps, {
    volunteerId: lead.volunteerId,
    assignmentId,
    to: phone,
    body: `Porchlight: can you help ${need.preferred_name} on ${need.area_label} ${byWhen(need.window_end, need.timezone)}? ${need.description}.${pairLine}`,
  });
  return { offered: true, assignmentId, volunteerId: lead.volunteerId, partnerId: partner?.volunteerId ?? null };
}

/** Moves offers nobody answered in time on to the next volunteer. Returns how many expired. */
export async function expireStaleOffers(deps: OfferDeps): Promise<number> {
  const { db, now = () => new Date() } = deps;
  const timeoutMs = readSettings(db).matching.offerTimeoutMinutes * 60 * 1000;
  const cutoff = new Date(now().getTime() - timeoutMs).toISOString();
  const stale = db.prepare("SELECT id, need_id FROM assignments WHERE status = 'offered' AND times_out = 1 AND offered_at < ?").all(cutoff) as Array<{
    id: string;
    need_id: string;
  }>;
  for (const row of stale) {
    transaction(db, () => {
      db.prepare("UPDATE assignments SET status = 'expired', responded_at = ? WHERE id = ?").run(now().toISOString(), row.id);
      db.prepare("UPDATE needs SET status = 'open' WHERE id = ? AND status = 'offered'").run(row.need_id);
    });
    await offerNeed(deps, row.need_id);
  }
  return stale.length;
}

/** The volunteer the engine would pick, without offering or texting: shown in the simulator. */
export function previewMatch(
  db: Database,
  needId: string,
  now: Date,
): { name: string | null; photoKey: string | null; reasons: string[]; partner: string | null } {
  const need = needSummary(db, needId);
  const ranked = need ? rankCandidates(db, needId, readSettings(db), now) : [];
  const top = ranked[0];
  const photoKey = top
    ? ((db.prepare("SELECT photo_key FROM volunteers WHERE id = ?").get(top.volunteerId) as { photo_key: string | null }).photo_key ?? null)
    : null;
  return {
    name: top?.name ?? null,
    photoKey,
    reasons: top?.reasons ?? [],
    partner: need?.needs_pair === 1 ? (ranked[1]?.name ?? null) : null,
  };
}
