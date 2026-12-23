import type { FastifyInstance } from "fastify";
import { currentPhoneCall } from "../calls/current.js";
import { REAL_NEED } from "../calls/repository.js";
import { json, type Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { clockLabel, dayLabel, hhmmLabel, localDayBounds, localParts } from "../db/time.js";
import { needsColdSnapCall } from "../scheduler/planner.js";
import { isColdSnap, latestForecast } from "../weather/state.js";

export interface PersonRef {
  id: string;
  name: string;
  photoKey: string | null;
}

interface ResidentRow {
  id: string;
  name: string;
  preferred_name: string;
  area_label: string;
  photo_key: string | null;
  care_level: string;
  lives_alone: number;
  age: number | null;
  call_days: string;
  coordinator_facts: string;
  tagline: string | null;
}

export const displayName = (row: { name: string; preferred_name: string }) =>
  `${row.preferred_name} ${row.name.split(" ").slice(-1)[0] ?? ""}`.trim();

const WEEKDAY = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const minus = (n: number) => String(n).replace("-", "\u2212");

function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** Short chips about a resident for the "Up next" card: lives alone, then what the club knows. */
function residentChips(row: ResidentRow): string[] {
  const chips = row.lives_alone === 1 ? ["Lives alone"] : [];
  if (row.tagline) chips.push(row.tagline.charAt(0).toUpperCase() + row.tagline.slice(1).split(";")[0]!);
  for (const fact of json.parse<Array<{ text: string }>>(row.coordinator_facts, [])) chips.push(fact.text.split(/[,;]/)[0]!);
  return chips.slice(0, 3);
}

export async function registerOverviewRoutes(
  app: FastifyInstance,
  { db, now, isRunning = () => false }: { db: Database; now: () => Date; isRunning?: (callId: string) => boolean },
): Promise<void> {
  app.get("/api/overview", async () => {
    const at = now();
    const settings = readSettings(db);
    const club = db.prepare("SELECT name, coordinator_name, timezone FROM clubs LIMIT 1").get() as { name: string; coordinator_name: string; timezone: string };
    const zone = club.timezone;
    const parts = localParts(at, zone);
    const forecast = latestForecast(db);
    const cold = isColdSnap(forecast, settings);
    const today = localDayBounds(at, zone);
    const resident = (id: string) =>
      db
        .prepare("SELECT id, name, preferred_name, area_label, photo_key, care_level, lives_alone, age, call_days, coordinator_facts, tagline FROM residents WHERE id = ?")
        .get(id) as unknown as ResidentRow;

    // The live call, with a line on what happened so far.
    const current = currentPhoneCall(db, isRunning);
    const liveRow = current ? { id: current.id, resident_id: current.residentId, started_at: current.startedAt } : undefined;
    let live = null;
    if (liveRow) {
      const who = resident(liveRow.resident_id);
      const need = db
        .prepare(
          `SELECT n.description, v.name AS volunteer FROM needs n LEFT JOIN assignments a ON a.need_id = n.id AND a.status IN ('offered', 'accepted')
           LEFT JOIN volunteers v ON v.id = a.volunteer_id WHERE n.call_id = ? ORDER BY n.created_at LIMIT 1`,
        )
        .get(liveRow.id) as { description: string; volunteer: string | null } | undefined;
      const summary = (db.prepare("SELECT summary FROM call_summaries WHERE call_id = ?").get(liveRow.id) as { summary: string } | undefined)?.summary;
      const line = need
        ? `${who.preferred_name} asked for help: ${need.description.toLowerCase()}. Porchlight logged it as a need${need.volunteer ? ` and found ${need.volunteer.split(" ")[0]} nearby` : ""}.`
        : (summary ?? `Porchlight is checking in with ${who.preferred_name}.`);
      live = { callId: liveRow.id, resident: { id: who.id, name: displayName(who), photoKey: who.photo_key }, startedAt: liveRow.started_at, line, sample: current!.sample, frozenSeconds: current!.frozenSeconds };
    }

    // Tonight in numbers.
    const callsToday = db
      .prepare("SELECT status FROM calls WHERE channel = 'phone' AND scheduled_for >= ? AND scheduled_for < ? AND trigger != 'retry'")
      .all(today.start.toISOString(), today.end.toISOString()) as Array<{ status: string }>;
    const waiting = db.prepare(`SELECT count(*) AS n FROM needs WHERE status IN ('open', 'offered') AND ${REAL_NEED}`).get() as { n: number };
    const onShift = db.prepare("SELECT count(*) AS n FROM volunteers WHERE active = 1 AND on_shift = 1").get() as { n: number };
    const checkSoon = db.prepare("SELECT count(*) AS n FROM residents WHERE care_level = 'yellow'").get() as { n: number };

    // Needs waiting for a student, with the student they were offered to.
    const needRows = db
      .prepare(
        `SELECT n.id, n.type, n.description, n.status, r.id AS resident_id, r.name, r.preferred_name, r.area_label, r.photo_key, r.care_level,
                v.id AS volunteer_id, v.name AS volunteer_name, v.photo_key AS volunteer_photo, a.reasons, a.status AS assignment_status
         FROM needs n JOIN residents r ON r.id = n.resident_id
         LEFT JOIN assignments a ON a.need_id = n.id AND a.status = 'offered'
         LEFT JOIN volunteers v ON v.id = a.volunteer_id
         WHERE n.status IN ('open', 'offered') AND ${REAL_NEED.replaceAll("call_id", "n.call_id")}
         ORDER BY CASE r.care_level WHEN 'red' THEN 0 WHEN 'yellow' THEN 1 ELSE 2 END, n.created_at DESC LIMIT 4`,
      )
      .all() as Array<{
      id: string;
      type: string;
      description: string;
      status: string;
      resident_id: string;
      name: string;
      preferred_name: string;
      area_label: string;
      photo_key: string | null;
      care_level: string;
      volunteer_id: string | null;
      volunteer_name: string | null;
      volunteer_photo: string | null;
      reasons: string | null;
    }>;
    const needs = needRows.map((row) => ({
      id: row.id,
      type: row.type,
      description: row.description,
      careLevel: row.care_level,
      resident: { id: row.resident_id, name: displayName(row), photoKey: row.photo_key, area: row.area_label },
      offeredTo: row.volunteer_id
        ? {
            id: row.volunteer_id,
            name: row.volunteer_name!,
            photoKey: row.volunteer_photo,
            distance: json.parse<string[]>(row.reasons ?? "[]", []).find((reason) => reason.endsWith("mi away")) ?? null,
          }
        : null,
    }));

    // Tonight's calls worth a look: the live one, finished calls that matter, misses, and the next one.
    const callRows = db
      .prepare(
        `SELECT c.id, c.resident_id, c.status, c.trigger, c.scheduled_for, c.started_at, c.duration_s, r.care_level,
                EXISTS (SELECT 1 FROM needs n WHERE n.call_id = c.id) AS had_need
         FROM calls c JOIN residents r ON r.id = c.resident_id
         WHERE c.channel = 'phone' AND c.scheduled_for >= ? AND c.scheduled_for < ? ORDER BY c.scheduled_for`,
      )
      .all(today.start.toISOString(), today.end.toISOString()) as Array<{
      id: string;
      resident_id: string;
      status: string;
      trigger: string;
      scheduled_for: string;
      started_at: string | null;
      duration_s: number | null;
      care_level: string;
      had_need: number;
    }>;
    const nextCall = callRows.find((row) => row.status === "scheduled" && row.trigger !== "retry" && row.scheduled_for > at.toISOString());
    const retryFor = (residentId: string) => callRows.find((row) => row.resident_id === residentId && row.trigger === "retry" && row.status === "scheduled");
    const picked = [
      ...callRows.filter((row) => row.status === "in_progress"),
      ...callRows.filter((row) => row.status === "completed" && (row.care_level !== "green" || row.had_need === 1)).reverse(),
      ...callRows.filter((row) => row.status === "no_answer"),
      ...(nextCall ? [nextCall] : []),
    ].slice(0, 6);
    const calls = picked.map((row) => {
      const who = resident(row.resident_id);
      let status: { kind: "live" | "done" | "miss" | "next"; label: string; short: string };
      if (row.status === "in_progress") status = { kind: "live", label: "On the call", short: "On the call" };
      else if (row.status === "completed") {
        const minutes = Math.max(1, Math.round((row.duration_s ?? 0) / 60));
        status = { kind: "done", label: `Done \u00b7 ${minutes} min`, short: `Done \u00b7 ${minutes} min` };
      } else if (row.status === "no_answer") {
        const retry = retryFor(row.resident_id);
        const when = retry ? clockLabel(retry.scheduled_for, zone, true) : null;
        status = { kind: "miss", label: when ? `No answer \u00b7 retry ${when}` : "No answer", short: when ? `Retry ${when}` : "No answer" };
      } else status = { kind: "next", label: "Up next", short: "Up next" };
      return {
        callId: row.id,
        resident: { id: who.id, name: displayName(who), photoKey: who.photo_key, area: who.area_label },
        time: clockLabel(row.started_at ?? row.scheduled_for, zone),
        careLevel: who.care_level,
        status,
      };
    });

    // Up next.
    let upNext = null;
    if (nextCall) {
      const who = resident(nextCall.resident_id);
      const last = db
        .prepare(
          `SELECT s.summary FROM call_summaries s JOIN calls c ON c.id = s.call_id
           WHERE s.resident_id = ? AND s.verified = 1 AND c.status = 'completed' AND c.channel = 'phone' ORDER BY c.started_at DESC LIMIT 1`,
        )
        .get(who.id) as { summary: string } | undefined;
      const days = json.parse<string[]>(who.call_days, []);
      upNext = {
        callId: nextCall.id,
        time: clockLabel(nextCall.scheduled_for, zone),
        resident: { id: who.id, name: displayName(who), photoKey: who.photo_key, area: who.area_label },
        plan: days.length === 1 ? "weekly check-in" : `${days.length} calls a week`,
        lastCall: last?.summary ?? null,
        chips: residentChips(who),
      };
    }

    // Students on shift: busy first, then those with an offer waiting, then by how long they are free.
    const shift = (
      db
        .prepare(
          `SELECT v.id, v.name, v.photo_key, v.busy_with, v.free_until FROM volunteers v WHERE v.active = 1 AND v.on_shift = 1
           ORDER BY v.busy_with IS NULL,
                    NOT EXISTS (SELECT 1 FROM assignments a WHERE a.volunteer_id = v.id AND a.status = 'offered'),
                    v.free_until DESC, v.name`,
        )
        .all() as Array<{
        id: string;
        name: string;
        photo_key: string | null;
        busy_with: string | null;
        free_until: string | null;
      }>
    ).map((row) => ({
      id: row.id,
      name: row.name,
      photoKey: row.photo_key,
      busy: row.busy_with !== null,
      status: row.busy_with ?? (row.free_until ? `Free until ${hhmmLabel(row.free_until, true)}` : "Free tonight"),
    }));

    const extraCalls = cold
      ? (db.prepare("SELECT age, lives_alone, care_level FROM residents").all() as Array<{ age: number | null; lives_alone: number; care_level: string }>).filter((row) =>
          needsColdSnapCall(row, settings),
        ).length
      : 0;

    return {
      now: at.toISOString(),
      dateLabel: `${WEEKDAY[parts.weekday]}, ${MONTH[parts.month - 1]} ${parts.day}`,
      greeting: `${greeting(parts.hour)}, ${club.coordinator_name.split(" ")[0]}`,
      weather: forecast ? { nowLabel: `${minus(forecast.nowC)}\u00b0C and ${forecast.summary}`, lowLabel: `${minus(forecast.minNext48hC)}\u00b0C` } : null,
      coldSnap: cold && forecast ? { lowLabel: `${minus(forecast.minNext48hC)}\u00b0C`, extraCalls } : null,
      live,
      stats: {
        callsFinished: callsToday.filter((row) => row.status === "completed").length,
        callsTonight: callsToday.length,
        needsWaiting: waiting.n,
        onShift: onShift.n,
        checkSoon: checkSoon.n,
      },
      alerts: openAlerts(zone, at),
      needs,
      calls,
      upNext,
      onShift: shift.slice(0, 3),
    };
  });

  /** Alerts the coordinator has not marked seen yet, newest first: emergencies, urgent problems and missed calls. */
  function openAlerts(zone: string, at: Date) {
    const rows = db
      .prepare(
        `SELECT a.id, a.kind, a.message, a.created_at, r.id AS resident_id, r.name, r.preferred_name, r.photo_key
         FROM alerts a JOIN residents r ON r.id = a.resident_id
         WHERE a.acknowledged_at IS NULL AND a.created_at <= ? ORDER BY a.created_at DESC LIMIT 5`,
      )
      .all(at.toISOString()) as Array<{ id: string; kind: string; message: string; created_at: string; resident_id: string; name: string; preferred_name: string; photo_key: string | null }>;
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind === "emergency" ? "emergency" : row.kind === "urgent" ? "urgent" : "missed",
      label: ALERT_LABEL[row.kind] ?? "Alert",
      resident: { id: row.resident_id, name: displayName(row), photoKey: row.photo_key },
      message: row.message,
      when: `${dayLabel(row.created_at, zone)}, ${clockLabel(row.created_at, zone)}`,
    }));
  }

  /** The coordinator has seen an alert; it leaves the Overview and stops raising the neighbor's care level. */
  app.post<{ Params: { id: string } }>("/api/alerts/:id/seen", async (request, reply) => {
    const result = db.prepare("UPDATE alerts SET acknowledged_at = ? WHERE id = ? AND acknowledged_at IS NULL").run(now().toISOString(), request.params.id);
    if (result.changes === 0) {
      const exists = db.prepare("SELECT 1 FROM alerts WHERE id = ?").get(request.params.id);
      if (!exists) return reply.code(404).send({ error: "Unknown alert" });
    }
    return { ok: true };
  });
}

const ALERT_LABEL: Record<string, string> = { emergency: "Emergency", urgent: "Urgent", missed_calls: "Missed calls" };

