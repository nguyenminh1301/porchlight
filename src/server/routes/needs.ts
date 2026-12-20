import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { REAL_NEED } from "../calls/repository.js";
import { json, transaction, type Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { clockLabel, dayLabel, hhmmLabel, localDayBounds, localParts, zonedToUtc } from "../db/time.js";
import { distanceMiles, rankCandidates } from "../matching/engine.js";
import { offerNeed } from "../matching/offers.js";
import type { SmsSender } from "../sms/sender.js";
import { displayName } from "./overview.js";

const assignBody = z.object({ volunteerId: z.string().trim().min(1).max(40) });
const doneBody = z.object({ hours: z.number().positive().max(12) });
const createBody = z.object({
  residentId: z.string().trim().min(1).max(40),
  type: z.string().trim().min(1).max(20),
  description: z.string().trim().min(3).max(120),
  urgency: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  dueBy: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
});

const DAY_SHORT = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

interface NeedRow {
  id: string;
  type: string;
  description: string;
  status: string;
  window_start: string | null;
  window_end: string | null;
  match_note: string | null;
  created_at: string;
  completed_at: string | null;
  call_id: string | null;
  call_started_at: string | null;
  resident_id: string;
  name: string;
  preferred_name: string;
  area_label: string;
  photo_key: string | null;
  care_level: string;
  timezone: string;
}

const sentence = (text: string) => {
  const trimmed = text.trim();
  return trimmed ? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}${/[.!?]$/.test(trimmed) ? "" : "."}` : "";
};

/** "Fri, 2 PM" for a start time, "By Fri, 10 AM" for a deadline, with "tonight" for today. */
function dueLabel(row: NeedRow, now: Date): string {
  const zone = row.timezone;
  const iso = row.window_start ?? row.window_end;
  if (!iso) return "No date";
  const parts = localParts(new Date(iso), zone);
  const today = localDayBounds(now, zone);
  const when = iso >= today.start.toISOString() && iso < today.end.toISOString() ? `tonight, ${clockLabel(iso, zone, true)}` : `${DAY_SHORT[parts.weekday]}, ${clockLabel(iso, zone, true)}`;
  return row.window_start ? sentence(when).replace(/\.$/, "") : `By ${when}`;
}

function sourceLabel(row: NeedRow, now: Date): string {
  if (!row.call_started_at) return `Added ${dayLabel(row.created_at, row.timezone)}`;
  const today = localDayBounds(now, row.timezone);
  if (row.call_started_at >= today.start.toISOString()) return `Tonight\u2019s call, ${clockLabel(row.created_at, row.timezone)}`;
  const parts = localParts(new Date(row.call_started_at), row.timezone);
  return `${DAY_SHORT[parts.weekday]} call, ${dayLabel(row.call_started_at, row.timezone).split(", ")[1]}`;
}

export async function registerNeedRoutes(app: FastifyInstance, { db, now, sms }: { db: Database; now: () => Date; sms: SmsSender }): Promise<void> {
  const needs = (where: string, ...args: Array<string | number>) =>
    db
      .prepare(
        `SELECT n.id, n.type, n.description, n.status, n.window_start, n.window_end, n.match_note, n.created_at, n.completed_at, n.call_id,
                c.started_at AS call_started_at, r.id AS resident_id, r.name, r.preferred_name, r.area_label, r.photo_key, r.care_level, cl.timezone
         FROM needs n JOIN residents r ON r.id = n.resident_id JOIN clubs cl ON cl.id = r.club_id LEFT JOIN calls c ON c.id = n.call_id
         WHERE ${where} AND ${REAL_NEED.replaceAll("call_id", "n.call_id")}`,
      )
      .all(...args) as unknown as NeedRow[];

  const resident = (row: NeedRow) => ({ id: row.resident_id, name: displayName(row), area: row.area_label, photoKey: row.photo_key });

  app.get("/api/needs", async () => {
    const at = now();
    const iso = at.toISOString();
    const assignment = db.prepare(
      `SELECT a.id, a.status, a.reasons, a.responded_at, a.completed_at, a.hours, v.id AS volunteer_id, v.name, v.photo_key, v.free_until, v.busy_with,
              p.name AS partner_name
       FROM assignments a JOIN volunteers v ON v.id = a.volunteer_id LEFT JOIN volunteers p ON p.id = a.partner_id
       WHERE a.need_id = ? AND a.status IN (?, ?) ORDER BY a.offered_at DESC LIMIT 1`,
    );
    const lastText = db.prepare("SELECT body FROM sms_log WHERE assignment_id = ? AND direction = 'out' AND created_at <= ? ORDER BY created_at DESC LIMIT 1");
    type AssignmentRow = {
      id: string;
      status: string;
      reasons: string;
      responded_at: string | null;
      completed_at: string | null;
      hours: number | null;
      volunteer_id: string;
      name: string;
      photo_key: string | null;
      free_until: string | null;
      busy_with: string | null;
      partner_name: string | null;
    };

    const rank = { red: 0, yellow: 1, green: 2 } as Record<string, number>;
    const waiting = needs("n.status IN ('open', 'offered')")
      .sort(
        (a, b) =>
          (rank[a.care_level] ?? 2) - (rank[b.care_level] ?? 2) ||
          Number(b.status === "offered") - Number(a.status === "offered") ||
          a.created_at.localeCompare(b.created_at),
      )
      .map((row) => {
        const offer = assignment.get(row.id, "offered", "offered") as AssignmentRow | undefined;
        const reasons = json.parse<string[]>(offer?.reasons ?? "[]", []);
        const distance = reasons.find((reason) => reason.endsWith("mi away"));
        const why = reasons.filter((reason) => reason !== distance && !/^Free (\w{3} )?until/.test(reason)).map(sentence).join(" ");
        const text = offer ? (lastText.get(offer.id, iso) as { body: string } | undefined)?.body : undefined;
        return {
          id: row.id,
          type: row.type,
          description: row.description,
          careLevel: row.care_level,
          resident: resident(row),
          source: sourceLabel(row, at),
          due: dueLabel(row, at),
          offeredTo: offer
            ? {
                id: offer.volunteer_id,
                name: offer.name,
                photoKey: offer.photo_key,
                line: [distance, offer.free_until ? `free until ${hhmmLabel(offer.free_until, true)}` : null].filter(Boolean).join(" \u00b7 "),
                why: why || "Best fit for the skill, distance and time.",
                partner: offer.partner_name,
                text: text ?? null,
              }
            : null,
          note: offer ? null : (row.match_note ?? "No student is free in time yet."),
        };
      });

    const inProgress = needs("n.status = 'assigned'").map((row) => {
      const taken = assignment.get(row.id, "accepted", "accepted") as AssignmentRow | undefined;
      const byCoordinator = taken && json.parse<string[]>(taken.reasons, []).includes("Assigned by the coordinator");
      return {
        id: row.id,
        type: row.type,
        description: row.description,
        resident: resident(row),
        student: taken
          ? {
              id: taken.volunteer_id,
              name: taken.name,
              photoKey: taken.photo_key,
              partner: taken.partner_name,
              line: taken.responded_at ? `${byCoordinator ? "Assigned by you" : "Said YES by text"} at ${clockLabel(taken.responded_at, row.timezone)}` : "Taken",
              onTheWay: taken.busy_with !== null,
            }
          : null,
        due: row.window_end ? dueLabel({ ...row, window_start: null }, at).replace(/^By tonight, (.+)$/, "Due tonight by $1").replace(/^By /, "Due by ") : null,
      };
    });

    const weekAgo = new Date(at.getTime() - 7 * 86_400_000).toISOString();
    const doneRows = needs("n.status = 'done' AND n.completed_at >= ? AND n.completed_at <= ?", weekAgo, iso).sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));
    const done = doneRows.map((row) => {
      const by = assignment.get(row.id, "completed", "completed") as AssignmentRow | undefined;
      return {
        id: row.id,
        type: row.type,
        description: row.description,
        resident: resident(row),
        by: by ? { name: by.name.split(" ")[0]!, photoKey: by.photo_key } : null,
        when: row.completed_at ? dayLabel(row.completed_at, row.timezone) : "",
      };
    });

    return { waiting, inProgress, done };
  });

  /** Students who could take a need: the ranked matches, then others with the skill who are not free in time. */
  app.get<{ Params: { id: string } }>("/api/needs/:id/candidates", async (request, reply) => {
    const need = db
      .prepare("SELECT n.id, n.type, r.lat, r.lng, r.preferred_name FROM needs n JOIN residents r ON r.id = n.resident_id WHERE n.id = ?")
      .get(request.params.id) as { id: string; type: string; lat: number; lng: number; preferred_name: string } | undefined;
    if (!need) return reply.code(404).send({ error: "Unknown need" });
    const ranked = rankCandidates(db, need.id, readSettings(db), now());
    const rankedIds = new Set(ranked.map((candidate) => candidate.volunteerId));
    const photos = new Map(
      (db.prepare("SELECT id, photo_key FROM volunteers").all() as Array<{ id: string; photo_key: string | null }>).map((row) => [row.id, row.photo_key]),
    );
    const others = (
      db.prepare("SELECT id, name, skills, has_car, lat, lng FROM volunteers WHERE active = 1").all() as Array<{
        id: string;
        name: string;
        skills: string;
        has_car: number;
        lat: number;
        lng: number;
      }>
    )
      .filter((row) => !rankedIds.has(row.id) && (need.type !== "ride" || row.has_car === 1))
      .map((row) => ({ row, miles: distanceMiles(need, row) }))
      .sort((a, b) => a.miles - b.miles)
      .slice(0, 6)
      .map(({ row, miles }) => ({ id: row.id, name: row.name, photoKey: photos.get(row.id) ?? null, line: `${miles.toFixed(1)} mi away \u00b7 not free in time`, free: false }));
    return {
      candidates: [
        ...ranked.map((candidate) => ({ id: candidate.volunteerId, name: candidate.name, photoKey: photos.get(candidate.volunteerId) ?? null, line: candidate.reasons.join(" \u00b7 "), free: true })),
        ...others,
      ],
    };
  });

  /** The coordinator confirms a student for a need, for example after a phone call with them. */
  app.post<{ Params: { id: string } }>("/api/needs/:id/assign", async (request, reply) => {
    const body = assignBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "volunteerId is required" });
    const need = db.prepare("SELECT id, status FROM needs WHERE id = ?").get(request.params.id) as { id: string; status: string } | undefined;
    if (!need) return reply.code(404).send({ error: "Unknown need" });
    if (!["open", "offered"].includes(need.status)) return reply.code(409).send({ error: "This need already has a student" });
    const volunteer = db.prepare("SELECT id FROM volunteers WHERE id = ? AND active = 1").get(body.data.volunteerId);
    if (!volunteer) return reply.code(404).send({ error: "Unknown volunteer" });

    const at = now().toISOString();
    transaction(db, () => {
      const offered = db.prepare("SELECT id FROM assignments WHERE need_id = ? AND volunteer_id = ? AND status = 'offered'").get(need.id, body.data.volunteerId) as
        | { id: string }
        | undefined;
      // Any other open offer on this need is withdrawn.
      db.prepare("UPDATE assignments SET status = 'withdrawn', responded_at = ? WHERE need_id = ? AND status = 'offered' AND volunteer_id != ?").run(at, need.id, body.data.volunteerId);
      if (offered) db.prepare("UPDATE assignments SET status = 'accepted', responded_at = ? WHERE id = ?").run(at, offered.id);
      else
        db.prepare(
          "INSERT INTO assignments (id, need_id, volunteer_id, status, reasons, offered_at, responded_at, times_out) VALUES (?, ?, ?, 'accepted', '[\"Assigned by the coordinator\"]', ?, ?, 0)",
        ).run(`a-${randomUUID()}`, need.id, body.data.volunteerId, at, at);
      db.prepare("UPDATE needs SET status = 'assigned' WHERE id = ?").run(need.id);
    });
    return { ok: true };
  });

  /** Marks a need done with the hours the student reported. */
  app.post<{ Params: { id: string } }>("/api/needs/:id/done", async (request, reply) => {
    const body = doneBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Hours must be between 0 and 12" });
    const taken = db.prepare("SELECT id, partner_id FROM assignments WHERE need_id = ? AND status = 'accepted'").get(request.params.id) as
      | { id: string; partner_id: string | null }
      | undefined;
    if (!taken) return reply.code(409).send({ error: "Nobody has taken this need yet" });
    const at = now().toISOString();
    const hours = Math.round(body.data.hours * 4) / 4;
    transaction(db, () => {
      db.prepare("UPDATE assignments SET status = 'completed', completed_at = ?, hours = ?, partner_hours = ? WHERE id = ?").run(at, hours, taken.partner_id ? hours : null, taken.id);
      db.prepare("UPDATE needs SET status = 'done', completed_at = ? WHERE id = ?").run(at, request.params.id);
    });
    return { ok: true };
  });

  /** A need the coordinator adds by hand; it is offered to the best free student straight away. */
  app.post("/api/needs", async (request, reply) => {
    const body = createBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Pick a neighbor, a type, a short description and a date" });
    const settings = readSettings(db);
    const who = db.prepare("SELECT r.id, c.timezone FROM residents r JOIN clubs c ON c.id = r.club_id WHERE r.id = ?").get(body.data.residentId) as
      | { id: string; timezone: string }
      | undefined;
    if (!who) return reply.code(404).send({ error: "Unknown neighbor" });
    const type = settings.needTypes.includes(body.data.type) ? body.data.type : "other";
    const [date, time] = body.data.dueBy.split("T") as [string, string];
    const [year, month, day] = date.split("-").map(Number) as [number, number, number];
    const due = zonedToUtc(year, month, day, time, who.timezone);
    if (due <= now()) return reply.code(400).send({ error: "Pick a time that has not passed" });
    const id = `n-${randomUUID()}`;
    db.prepare(
      `INSERT INTO needs (id, resident_id, call_id, type, description, urgency, window_end, status, needs_pair, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, 'open', ?, ?)`,
    ).run(id, who.id, type, body.data.description, body.data.urgency, due.toISOString(), type === "visit" ? 1 : 0, now().toISOString());
    const offer = await offerNeed({ db, sms, logger: request.log, now }, id);
    return { id, offered: offer.offered };
  });
}
