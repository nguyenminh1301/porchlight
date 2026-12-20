import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { json, type Database } from "../db/database.js";
import { dayLabel, hhmmLabel, localParts, zonedToUtc } from "../db/time.js";

const SKILL_LABEL: Record<string, string> = {
  groceries: "Groceries",
  meals: "Meals",
  snow: "Snow",
  repairs: "Repairs",
  rides: "Rides",
  visits: "Visits",
  errands: "Errands",
  tech: "Tech help",
};
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const approveBody = z.object({ ids: z.array(z.string().min(1).max(60)).min(1).max(50) });

interface VolunteerRow {
  id: string;
  name: string;
  year_label: string | null;
  study_label: string | null;
  photo_key: string | null;
  skills: string;
  has_car: number;
  on_shift: number;
  free_until: string | null;
  busy_with: string | null;
  back_on: string | null;
}

/** Quotes a CSV cell and keeps spreadsheet apps from reading it as a formula. */
export function csvCell(value: string | number | null): string {
  const text = value === null ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function registerVolunteerRoutes(app: FastifyInstance, { db, now }: { db: Database; now: () => Date }): Promise<void> {
  const zone = () => (db.prepare("SELECT timezone FROM clubs LIMIT 1").get() as { timezone: string }).timezone;
  const monthStart = (at: Date, tz: string) => {
    const parts = localParts(at, tz);
    return zonedToUtc(parts.year, parts.month, 1, "00:00", tz);
  };

  app.get("/api/volunteers", async () => {
    const at = now();
    const tz = zone();
    const since = monthStart(at, tz).toISOString();
    const month = MONTH_LONG[localParts(at, tz).month - 1]!;
    const rows = db
      .prepare("SELECT id, name, year_label, study_label, photo_key, skills, has_car, on_shift, free_until, busy_with, back_on FROM volunteers WHERE active = 1")
      .all() as unknown as VolunteerRow[];
    const monthStats = db.prepare(
      `SELECT count(*) AS done, coalesce(sum(CASE WHEN a.volunteer_id = ? THEN a.hours ELSE a.partner_hours END), 0) AS hours
       FROM assignments a WHERE (a.volunteer_id = ? OR a.partner_id = ?) AND a.status = 'completed' AND a.completed_at >= ? AND a.completed_at <= ?`,
    );

    const volunteers = rows
      .map((row) => {
        const stats = monthStats.get(row.id, row.id, row.id, since, at.toISOString()) as { done: number; hours: number };
        const skills = json.parse<string[]>(row.skills, []).map((skill) => SKILL_LABEL[skill] ?? skill);
        const status = row.busy_with
          ? { kind: "busy", text: row.busy_with }
          : row.on_shift
            ? { kind: "free", text: row.free_until ? `Free until ${hhmmLabel(row.free_until, true)}` : "On shift" }
            : { kind: "off", text: row.back_on ? `Off tonight \u00b7 back ${row.back_on.charAt(0).toUpperCase()}${row.back_on.slice(1)}` : "Off tonight" };
        return {
          id: row.id,
          name: row.name,
          study: [row.year_label, row.study_label].filter(Boolean).join(" \u00b7 "),
          photoKey: row.photo_key,
          onShift: row.on_shift === 1,
          hasCar: row.has_car === 1,
          status,
          skills: row.has_car ? ["Has a car", ...skills.filter((skill) => skill !== "Rides")] : skills,
          hours: Math.round(stats.hours * 10) / 10,
          done: stats.done,
        };
      })
      .sort((a, b) => Number(b.onShift) - Number(a.onShift) || b.hours - a.hours || a.name.localeCompare(b.name));

    const totals = db
      .prepare(
        `SELECT count(DISTINCT need_id) AS done, coalesce(sum(coalesce(hours, 0) + coalesce(partner_hours, 0)), 0) AS hours
         FROM assignments WHERE status = 'completed' AND completed_at >= ? AND completed_at <= ?`,
      )
      .get(since, at.toISOString()) as { done: number; hours: number };

    const toCheck = (
      db
        .prepare(
          `SELECT a.id, a.hours, a.completed_at, v.name, v.photo_key, n.description, n.type, r.preferred_name,
                  (SELECT body FROM sms_log s WHERE s.assignment_id = a.id AND s.direction = 'in' AND upper(s.body) LIKE 'DONE%' ORDER BY s.created_at DESC LIMIT 1) AS reply
           FROM assignments a JOIN volunteers v ON v.id = a.volunteer_id JOIN needs n ON n.id = a.need_id JOIN residents r ON r.id = n.resident_id
           WHERE a.status = 'completed' AND a.hours IS NOT NULL AND a.hours_approved_at IS NULL AND a.completed_at <= ?
           ORDER BY a.completed_at DESC`,
        )
        .all(at.toISOString()) as Array<{
        id: string;
        hours: number;
        completed_at: string;
        name: string;
        photo_key: string | null;
        description: string;
        type: string;
        preferred_name: string;
        reply: string | null;
      }>
    ).map((row) => ({
      id: row.id,
      name: row.name.split(" ")[0]!,
      photoKey: row.photo_key,
      hours: row.hours,
      task: `${row.description} for ${row.preferred_name}`,
      how: `${row.reply ? `Texted \u201c${row.reply.trim().toUpperCase()}\u201d` : "Marked done"} \u00b7 ${dayLabel(row.completed_at, tz)}`,
    }));

    const idle = volunteers.filter((volunteer) => volunteer.done === 0).map((volunteer) => ({ name: volunteer.name, photoKey: volunteer.photoKey }));

    return {
      month,
      stats: { students: volunteers.length, onShift: volunteers.filter((volunteer) => volunteer.onShift).length, hours: Math.round(totals.hours * 10) / 10, done: totals.done },
      volunteers,
      toCheck,
      idle,
    };
  });

  app.post("/api/volunteers/hours/approve", async (request, reply) => {
    const body = approveBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Pick the hours to approve" });
    const statement = db.prepare("UPDATE assignments SET hours_approved_at = ? WHERE id = ? AND status = 'completed' AND hours_approved_at IS NULL");
    let approved = 0;
    for (const id of body.data.ids) approved += Number(statement.run(now().toISOString(), id).changes);
    return { approved };
  });

  /** Approved service hours, one row per student and task, for the club's records. */
  app.get("/api/volunteers/hours.csv", async (_request, reply) => {
    const tz = zone();
    const rows = db
      .prepare(
        `SELECT v.name, a.completed_at, n.description, r.area_label, a.hours AS hours, 'lead' AS role FROM assignments a
           JOIN volunteers v ON v.id = a.volunteer_id JOIN needs n ON n.id = a.need_id JOIN residents r ON r.id = n.resident_id
           WHERE a.status = 'completed' AND a.hours_approved_at IS NOT NULL
         UNION ALL
         SELECT v.name, a.completed_at, n.description, r.area_label, a.partner_hours AS hours, 'partner' AS role FROM assignments a
           JOIN volunteers v ON v.id = a.partner_id JOIN needs n ON n.id = a.need_id JOIN residents r ON r.id = n.resident_id
           WHERE a.status = 'completed' AND a.hours_approved_at IS NOT NULL AND a.partner_hours IS NOT NULL
         ORDER BY 2`,
      )
      .all() as Array<{ name: string; completed_at: string; description: string; area_label: string; hours: number; role: string }>;
    const lines = [
      ["Student", "Date", "Task", "Area", "Hours", "Role"].join(","),
      ...rows.map((row) => {
        const parts = localParts(new Date(row.completed_at), tz);
        const date = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
        return [row.name, date, row.description, row.area_label, row.hours, row.role].map(csvCell).join(",");
      }),
    ];
    return reply
      .type("text/csv; charset=utf-8")
      .header("content-disposition", 'attachment; filename="porchlight-service-hours.csv"')
      .send(`${lines.join("\n")}\n`);
  });
}
