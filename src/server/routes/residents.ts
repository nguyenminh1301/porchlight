import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { REAL_NEED } from "../calls/repository.js";
import type { CareFactor } from "../care/levels.js";
import { json, type Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { clockLabel, dayLabel, hhmmLabel, localDayBounds, localParts, longDayLabel, monthDayLabel, relativeCallLabel } from "../db/time.js";
import { planRegularCalls } from "../scheduler/planner.js";
import { isColdSnap, latestForecast } from "../weather/state.js";
import { displayName } from "./overview.js";

interface ResidentRow {
  id: string;
  name: string;
  preferred_name: string;
  age: number | null;
  phone: string;
  area_label: string;
  photo_key: string | null;
  lives_alone: number;
  living_with: string | null;
  consent_at: string | null;
  consent_recorded_by: string | null;
  emergency_contact_name: string | null;
  emergency_contact_relation: string | null;
  emergency_contact_phone: string | null;
  call_days: string;
  call_time: string;
  care_level: "green" | "yellow" | "red";
  care_reasons: string;
  care_changed_at: string | null;
  coordinator_facts: string;
  timezone: string;
}

const COLUMNS = `r.id, r.name, r.preferred_name, r.age, r.phone, r.area_label, r.photo_key, r.lives_alone, r.living_with, r.consent_at,
  r.consent_recorded_by, r.emergency_contact_name, r.emergency_contact_relation, r.emergency_contact_phone, r.call_days, r.call_time,
  r.care_level, r.care_reasons, r.care_changed_at, r.coordinator_facts, c.timezone`;

const REASON_PHRASE: Partial<Record<CareFactor["key"], string>> = {
  riskHeard: "a risk heard on the call",
  cold: "the cold snap",
  alerts: "an emergency alert nobody has seen yet",
};

const LEVEL_RANK = { red: 0, yellow: 1, green: 2 } as const;
const DAY_NAMES: Record<string, string> = { mon: "Mondays", tue: "Tuesdays", wed: "Wednesdays", thu: "Thursdays", fri: "Fridays", sat: "Saturdays", sun: "Sundays" };
const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** First clause of a call summary, for one line in a list ("Low on groceries"). */
export function shortSummary(summary: string): string {
  const first = summary.split(/[.;,]/)[0]!.trim();
  return first.length > 48 ? `${first.slice(0, 45).trimEnd()}\u2026` : first;
}

function joinWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** "Tuesdays and Thursdays, 7:00 PM". */
export function planLabel(days: string[], time: string): string {
  const sorted = [...days].sort((a, b) => WEEK.indexOf(a) - WEEK.indexOf(b));
  return `${joinWords(sorted.map((day) => DAY_NAMES[day] ?? day))}, ${hhmmLabel(time)}`;
}

/** How a single past call looked, for the history list. */
function callLevel(mood: string | null, urgency: string | null): "green" | "yellow" | "red" {
  if (urgency === "high" || urgency === "urgent") return "red";
  if (mood === "low" || mood === "fair") return "yellow";
  return "green";
}

const planBody = z.object({
  callDays: z.array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).min(1).max(7),
  callTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});
const noteBody = z.object({ text: z.string().trim().min(3).max(160) });

export async function registerResidentRoutes(app: FastifyInstance, { db, now }: { db: Database; now: () => Date }): Promise<void> {
  const load = (id: string) => db.prepare(`SELECT ${COLUMNS} FROM residents r JOIN clubs c ON c.id = r.club_id WHERE r.id = ?`).get(id) as ResidentRow | undefined;

  app.get("/api/residents", async () => {
    const at = now();
    const settings = readSettings(db);
    const rows = db.prepare(`SELECT ${COLUMNS} FROM residents r JOIN clubs c ON c.id = r.club_id`).all() as unknown as ResidentRow[];
    const lastCall = db.prepare(
      `SELECT c.status, coalesce(c.started_at, c.scheduled_for) AS at, s.summary FROM calls c LEFT JOIN call_summaries s ON s.call_id = c.id
       WHERE c.resident_id = ? AND c.channel = 'phone' AND c.status IN ('completed', 'no_answer', 'in_progress') AND coalesce(c.started_at, c.scheduled_for) <= ?
       ORDER BY coalesce(c.started_at, c.scheduled_for) DESC LIMIT 1`,
    );
    const nextCall = db.prepare(
      "SELECT scheduled_for FROM calls WHERE resident_id = ? AND channel = 'phone' AND status = 'scheduled' AND scheduled_for > ? ORDER BY scheduled_for LIMIT 1",
    );
    const needs = db.prepare(`SELECT status FROM needs WHERE resident_id = ? AND status IN ('open', 'offered', 'assigned') AND ${REAL_NEED}`);

    const residents = rows
      .map((row) => {
        const last = lastCall.get(row.id, at.toISOString()) as { status: string; at: string; summary: string | null } | undefined;
        const next = nextCall.get(row.id, at.toISOString()) as { scheduled_for: string } | undefined;
        const open = needs.all(row.id) as Array<{ status: string }>;
        const waiting = open.filter((need) => need.status !== "assigned").length;
        return {
          id: row.id,
          name: displayName(row),
          area: row.area_label,
          photoKey: row.photo_key,
          careLevel: row.care_level,
          lastCall: last
            ? {
                live: last.status === "in_progress",
                when: relativeCallLabel(last.at, at, row.timezone),
                what: last.status === "no_answer" ? "No answer" : last.summary ? shortSummary(last.summary) : "",
              }
            : null,
          nextCall: next ? relativeCallLabel(next.scheduled_for, at, row.timezone) : null,
          nextAt: next?.scheduled_for ?? null,
          needs: waiting ? { kind: "need", label: `${waiting} open` } : open.length ? { kind: "done", label: `${open.length} in progress` } : null,
        };
      })
      .sort((a, b) => LEVEL_RANK[a.careLevel] - LEVEL_RANK[b.careLevel] || (a.nextAt ?? "9").localeCompare(b.nextAt ?? "9") || a.name.localeCompare(b.name));

    const forecast = latestForecast(db);
    const extra = isColdSnap(forecast, settings)
      ? (db.prepare("SELECT count(DISTINCT resident_id) AS n FROM calls WHERE trigger = 'weather' AND status = 'scheduled' AND scheduled_for > ?").get(at.toISOString()) as { n: number }).n
      : 0;
    return { residents, coldSnapCalls: extra };
  });

  app.get<{ Params: { id: string } }>("/api/residents/:id", async (request, reply) => {
    const row = load(request.params.id);
    if (!row) return reply.code(404).send({ error: "Unknown resident" });
    const at = now();
    const zone = row.timezone;
    const settings = readSettings(db);

    const live = db
      .prepare("SELECT id, started_at FROM calls WHERE resident_id = ? AND channel = 'phone' AND status = 'in_progress' ORDER BY started_at DESC LIMIT 1")
      .get(row.id) as { id: string; started_at: string } | undefined;

    const past = db
      .prepare(
        `SELECT c.id, c.status, coalesce(c.started_at, c.scheduled_for) AS at, c.duration_s, s.summary, s.mood, s.urgency, s.facts, s.verified,
                json_array_length(c.transcript) AS turns
         FROM calls c LEFT JOIN call_summaries s ON s.call_id = c.id
         WHERE c.resident_id = ? AND c.channel = 'phone' AND c.status IN ('completed', 'no_answer') ORDER BY coalesce(c.started_at, c.scheduled_for) DESC`,
      )
      .all(row.id) as Array<{
      id: string;
      status: string;
      at: string;
      duration_s: number | null;
      summary: string | null;
      mood: string | null;
      urgency: string | null;
      facts: string | null;
      verified: number | null;
      turns: number;
    }>;
    const completed = past.filter((call) => call.status === "completed");
    const durations = completed.map((call) => call.duration_s ?? 0).filter((seconds) => seconds > 0).sort((a, b) => a - b);
    const typical = durations.length ? Math.round(durations[Math.floor(durations.length / 2)]! / 60) : null;
    const first = completed.at(-1);
    const doneNeeds = db.prepare("SELECT count(*) AS n FROM needs WHERE resident_id = ? AND status = 'done'").get(row.id) as { n: number };
    const upcoming = db
      .prepare("SELECT id, trigger, scheduled_for FROM calls WHERE resident_id = ? AND channel = 'phone' AND status = 'scheduled' AND scheduled_for > ? ORDER BY scheduled_for")
      .all(row.id, at.toISOString()) as Array<{ id: string; trigger: string; scheduled_for: string }>;

    const factors = json.parse<CareFactor[]>(row.care_reasons, []);
    const notable = factors.filter((factor) => factor.key !== "noVisit");
    const why =
      row.care_level === "green"
        ? null
        : `Porchlight ${row.care_level === "red" ? "raised" : "set"} ${row.preferred_name}\u2019s care level because of ${joinWords(
            notable.map((factor) => `${REASON_PHRASE[factor.key] ?? factor.label.charAt(0).toLowerCase() + factor.label.slice(1)} (${factor.detail.charAt(0).toLowerCase()}${factor.detail.slice(1)})`),
          )}.`;

    const needs = (
      db
        .prepare(
          `SELECT n.id, n.type, n.description, n.status, n.created_at, v.id AS volunteer_id, v.name AS volunteer_name, a.reasons, a.status AS assignment_status
           FROM needs n LEFT JOIN assignments a ON a.need_id = n.id AND a.status IN ('offered', 'accepted')
           LEFT JOIN volunteers v ON v.id = a.volunteer_id
           WHERE n.resident_id = ? AND n.status IN ('open', 'offered', 'assigned') AND ${REAL_NEED.replaceAll("call_id", "n.call_id")} ORDER BY n.created_at DESC`,
        )
        .all(row.id) as Array<{
        id: string;
        type: string;
        description: string;
        status: string;
        created_at: string;
        volunteer_id: string | null;
        volunteer_name: string | null;
        reasons: string | null;
        assignment_status: string | null;
      }>
    ).map((need) => {
      const distance = json.parse<string[]>(need.reasons ?? "[]", []).find((reason) => reason.endsWith("mi away"));
      const first = need.volunteer_name?.split(" ")[0];
      const logged = localDayBounds(at, zone).start.toISOString() <= need.created_at ? "Logged tonight" : `Logged ${dayLabel(need.created_at, zone)}`;
      const who = need.assignment_status === "accepted" ? `${first} is on it` : first ? `${first} is ${distance ?? "nearby"}` : "No one free yet";
      return {
        id: need.id,
        type: need.type,
        description: need.description,
        line: `${logged} \u00b7 ${who}`,
        assign: need.assignment_status === "offered" && need.volunteer_id ? { volunteerId: need.volunteer_id, firstName: first! } : null,
        findHelp: !need.volunteer_id,
      };
    });

    const memories = [
      ...past
        .filter((call) => call.verified === 1)
        .flatMap((call) => json.parse<string[]>(call.facts ?? "[]", []).map((fact) => ({ text: fact.endsWith(".") ? fact : `${fact}.`, source: `${monthDayLabel(call.at, zone)} call` }))),
      ...json.parse<Array<{ text: string; addedBy?: string }>>(row.coordinator_facts, []).map((fact) => ({
        text: fact.text.endsWith(".") ? fact.text : `${fact.text}.`,
        source: `Added by ${fact.addedBy ?? "the coordinator"}`,
      })),
    ];
    const seen = new Set<string>();
    const remembers = memories.filter((memory) => !seen.has(memory.text) && seen.add(memory.text)).slice(0, 6);

    const coldCalls = upcoming.filter((call) => call.trigger === "weather");
    const parts = row.care_changed_at ? localParts(new Date(row.care_changed_at), zone) : null;
    const changedToday = row.care_changed_at && row.care_changed_at >= localDayBounds(at, zone).start.toISOString();

    return {
      id: row.id,
      name: displayName(row),
      preferredName: row.preferred_name,
      photoKey: row.photo_key,
      facts: [row.age ? String(row.age) : null, row.area_label, row.lives_alone ? "Lives alone" : row.living_with ? `Lives with ${row.living_with}` : null].filter(Boolean),
      careLevel: row.care_level,
      careChanged: row.care_changed_at && parts
        ? `Changed ${changedToday ? `${parts.hour >= 17 ? "tonight" : "today"} at ${clockLabel(row.care_changed_at, zone)}` : `on ${dayLabel(row.care_changed_at, zone)}`}`
        : null,
      careFactors: factors,
      why,
      needs,
      live: live ? { callId: live.id, startedAt: live.started_at, startedLabel: clockLabel(live.started_at, zone), now: at.toISOString() } : null,
      stats: {
        calls: completed.length,
        since: first ? monthDayLabel(first.at, zone) : null,
        typicalMinutes: typical,
        needsDone: doneNeeds.n,
        nextCall: upcoming[0] ? relativeCallLabel(upcoming[0].scheduled_for, at, zone) : null,
      },
      pastCalls: past.slice(0, 6).map((call) => ({
        id: call.id,
        day: dayLabel(call.at, zone),
        detail: call.status === "no_answer" ? `${clockLabel(call.at, zone)} \u00b7 no answer` : `${clockLabel(call.at, zone)} \u00b7 ${Math.max(1, Math.round((call.duration_s ?? 0) / 60))} min`,
        summary: call.status === "no_answer" ? "No answer." : (call.summary ?? "No summary yet."),
        careLevel: call.status === "no_answer" ? "yellow" : callLevel(call.mood, call.urgency),
        hasTranscript: call.turns > 0,
      })),
      totalCalls: past.length,
      remembers,
      plan: {
        regular: planLabel(json.parse<string[]>(row.call_days, []), row.call_time),
        callDays: json.parse<string[]>(row.call_days, []),
        callTime: row.call_time,
        extra: coldCalls.map((call) => ({ label: `${longDayLabel(call.scheduled_for, zone)}, ${clockLabel(call.scheduled_for, zone)}`, why: "Extra call for the cold snap" })),
        noAnswer: `Try again in ${settings.retry.delayMinutes % 60 === 0 ? `${settings.retry.delayMinutes / 60} hour${settings.retry.delayMinutes === 60 ? "" : "s"}` : `${settings.retry.delayMinutes} minutes`}, then alert you`,
      },
      contacts: {
        phone: row.phone,
        emergency: row.emergency_contact_name
          ? { name: `${row.emergency_contact_name}${row.emergency_contact_relation ? `, ${row.emergency_contact_relation}` : ""}`, phone: row.emergency_contact_phone }
          : null,
        consent: row.consent_at ? { label: `Agreed to calls on ${monthDayLabel(row.consent_at, zone)}`, by: row.consent_recorded_by } : null,
      },
    };
  });

  app.get<{ Params: { id: string } }>("/api/calls/:id/transcript", async (request, reply) => {
    const call = db.prepare("SELECT transcript FROM calls WHERE id = ?").get(request.params.id) as { transcript: string } | undefined;
    if (!call) return reply.code(404).send({ error: "Unknown call" });
    return { turns: json.parse<Array<{ role: string; text: string }>>(call.transcript, []) };
  });

  /** A note the coordinator wants Porchlight to know on every call. */
  app.post<{ Params: { id: string } }>("/api/residents/:id/notes", async (request, reply) => {
    const body = noteBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Write a note of 3 to 160 characters" });
    const row = load(request.params.id);
    if (!row) return reply.code(404).send({ error: "Unknown resident" });
    const club = db.prepare("SELECT coordinator_name FROM clubs LIMIT 1").get() as { coordinator_name: string };
    const facts = [...json.parse<Array<{ text: string; addedBy?: string }>>(row.coordinator_facts, []), { text: body.data.text, addedBy: club.coordinator_name.split(" ")[0] }];
    db.prepare("UPDATE residents SET coordinator_facts = ? WHERE id = ?").run(JSON.stringify(facts.slice(-12)), row.id);
    return { ok: true };
  });

  /** Changes the regular call plan. Future regular calls are rebooked by the scheduler. */
  app.put<{ Params: { id: string } }>("/api/residents/:id/plan", async (request, reply) => {
    const body = planBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Pick at least one day and a time like 19:00" });
    const row = load(request.params.id);
    if (!row) return reply.code(404).send({ error: "Unknown resident" });
    db.prepare("UPDATE residents SET call_days = ?, call_time = ? WHERE id = ?").run(JSON.stringify([...new Set(body.data.callDays)]), body.data.callTime, row.id);
    db.prepare("DELETE FROM calls WHERE resident_id = ? AND channel = 'phone' AND trigger = 'scheduled' AND status = 'scheduled' AND scheduled_for > ?").run(
      row.id,
      now().toISOString(),
    );
    planRegularCalls(db, now());
    return { ok: true };
  });
}
