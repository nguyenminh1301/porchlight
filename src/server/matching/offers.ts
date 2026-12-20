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
 * Offers an open need to the best free volunteer (with a partner for home visits) and texts them.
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
    body: `Porchlight: can you help ${need.preferred_name} on ${need.area_label} ${byWhen(need.window_end, need.timezone)}? ${need.description}.${pairLine} Reply YES or NO.`,
  });
  return { offered: true, assignmentId, volunteerId: lead.volunteerId, partnerId: partner?.volunteerId ?? null };
}

interface PendingAssignment {
  id: string;
  need_id: string;
  volunteer_id: string;
  partner_id: string | null;
  status: string;
  phone: string;
}

const digits = (phone: string) => phone.replace(/\D/g, "").slice(-10);

/**
 * Finds whose reply this is. Volunteers are matched by phone. Replies from the demo phone (which
 * receives every offer during a demo) go to the most recent open assignment.
 */
function assignmentForReply(db: Database, from: string, demoPhone: string | undefined): PendingAssignment | undefined {
  const rows = db
    .prepare(
      `SELECT a.id, a.need_id, a.volunteer_id, a.partner_id, a.status, v.phone
       FROM assignments a JOIN volunteers v ON v.id = a.volunteer_id
       WHERE a.status IN ('offered', 'accepted') ORDER BY a.offered_at DESC`,
    )
    .all() as unknown as PendingAssignment[];
  const own = rows.find((row) => digits(row.phone) === digits(from));
  if (own) return own;
  if (demoPhone && digits(demoPhone) === digits(from)) return rows[0];
  return undefined;
}

export const REPLY_HELP = "Porchlight: reply YES to take it, NO to pass, or DONE and your hours (like DONE 1.5) when it's finished.";

/** Handles a volunteer's text: YES, NO or DONE <hours>. Returns the text to send back. */
export async function handleVolunteerReply(
  deps: OfferDeps & { demoPhone?: string },
  input: { from: string; body: string },
): Promise<string> {
  const { db, now = () => new Date() } = deps;
  const assignment = assignmentForReply(db, input.from, deps.demoPhone);
  db.prepare("INSERT INTO sms_log (volunteer_id, assignment_id, direction, body, created_at) VALUES (?, ?, 'in', ?, ?)").run(
    assignment?.volunteer_id ?? null,
    assignment?.id ?? null,
    input.body.slice(0, 320),
    now().toISOString(),
  );
  if (!assignment) return "Porchlight: there's nothing waiting for you right now. Thanks for checking in!";

  const words = input.body.trim().toUpperCase().split(/\s+/);
  const command = words[0] ?? "";
  const need = needSummary(db, assignment.need_id)!;
  const at = now().toISOString();

  if (["YES", "Y", "OK", "SURE"].includes(command) && assignment.status === "offered") {
    transaction(db, () => {
      db.prepare("UPDATE assignments SET status = 'accepted', responded_at = ? WHERE id = ?").run(at, assignment.id);
      db.prepare("UPDATE needs SET status = 'assigned' WHERE id = ?").run(assignment.need_id);
    });
    const partner = assignment.partner_id
      ? (db.prepare("SELECT name FROM volunteers WHERE id = ?").get(assignment.partner_id) as { name: string } | undefined)?.name
      : undefined;
    const withPartner = partner ? ` You're going with ${partner}.` : "";
    return `Porchlight: thank you! ${need.preferred_name} is at ${need.address}. ${need.description}, ${byWhen(need.window_end, need.timezone)}.${withPartner} Text DONE and your hours when it's finished.`;
  }

  if (["NO", "N", "PASS"].includes(command) && assignment.status === "offered") {
    transaction(db, () => {
      db.prepare("UPDATE assignments SET status = 'declined', responded_at = ? WHERE id = ?").run(at, assignment.id);
      db.prepare("UPDATE needs SET status = 'open' WHERE id = ?").run(assignment.need_id);
    });
    await offerNeed(deps, assignment.need_id);
    return "Porchlight: no problem, we'll ask someone else. Thanks for letting us know.";
  }

  if (command === "DONE" && assignment.status === "accepted") {
    const hours = Number.parseFloat(words[1] ?? "");
    if (!Number.isFinite(hours) || hours <= 0 || hours > 12) return "Porchlight: how long did it take? Reply DONE and the hours, like DONE 1.5.";
    const rounded = Math.round(hours * 4) / 4;
    transaction(db, () => {
      db.prepare("UPDATE assignments SET status = 'completed', completed_at = ?, hours = ?, partner_hours = ? WHERE id = ?").run(
        at,
        rounded,
        assignment.partner_id ? rounded : null,
        assignment.id,
      );
      db.prepare("UPDATE needs SET status = 'done', completed_at = ? WHERE id = ?").run(at, assignment.need_id);
    });
    return `Porchlight: logged ${rounded} hour${rounded === 1 ? "" : "s"}. Thank you for helping ${need.preferred_name}!`;
  }

  return REPLY_HELP;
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
