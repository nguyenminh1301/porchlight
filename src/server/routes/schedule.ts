import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { REAL_NEED } from "../calls/repository.js";
import { json, type Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { addDays, clockLabel, hhmmLabel, localDate, localParts, zonedToUtc } from "../db/time.js";
import { isColdSnap, latestForecast } from "../weather/state.js";
import { displayName } from "./overview.js";
import { shortSummary } from "./residents.js";

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NEED_TITLE: Record<string, string> = {
  snow: "Snow help",
  groceries: "Groceries",
  ride: "A ride",
  meal: "A meal",
  visit: "A visit",
  errand: "An errand",
  tech: "Phone help",
};
const dayQuery = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
const addBody = z.object({ residentId: z.string().trim().min(1).max(40), at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/) });

type Day = { year: number; month: number; day: number };
const iso = (day: Day) => `${day.year}-${String(day.month).padStart(2, "0")}-${String(day.day).padStart(2, "0")}`;
const weekdayIndex = (day: Day) => new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
const minus = (n: number) => String(n).replace("-", "\u2212");

interface CallRow {
  id: string;
  resident_id: string;
  trigger: string;
  status: string;
  scheduled_for: string;
  started_at: string | null;
  name: string;
  preferred_name: string;
  photo_key: string | null;
}

interface NeedRow {
  id: string;
  type: string;
  description: string;
  status: string;
  window_start: string | null;
  window_end: string | null;
  match_note: string | null;
  preferred_name: string;
  name: string;
  photo_key: string | null;
  volunteer_name: string | null;
  volunteer_photo: string | null;
  busy_with: string | null;
  assignment_status: string | null;
}

export async function registerScheduleRoutes(app: FastifyInstance, { db, now }: { db: Database; now: () => Date }): Promise<void> {
  const zone = () => (db.prepare("SELECT timezone FROM clubs LIMIT 1").get() as { timezone: string }).timezone;
  const bounds = (day: Day, tz: string) => {
    const next = addDays(day, 1);
    return { start: zonedToUtc(day.year, day.month, day.day, "00:00", tz).toISOString(), end: zonedToUtc(next.year, next.month, next.day, "00:00", tz).toISOString() };
  };
  const callsOn = (day: Day, tz: string) => {
    const { start, end } = bounds(day, tz);
    return db
      .prepare(
        `SELECT c.id, c.resident_id, c.trigger, c.status, c.scheduled_for, c.started_at, r.name, r.preferred_name, r.photo_key
         FROM calls c JOIN residents r ON r.id = c.resident_id
         WHERE c.channel = 'phone' AND c.scheduled_for >= ? AND c.scheduled_for < ? AND c.status != 'failed' ORDER BY c.scheduled_for, c.id`,
      )
      .all(start, end) as unknown as CallRow[];
  };
  const needsOn = (day: Day, tz: string) => {
    const { start, end } = bounds(day, tz);
    return db
      .prepare(
        `SELECT n.id, n.type, n.description, n.status, n.window_start, n.window_end, n.match_note, r.preferred_name, r.name, r.photo_key,
                v.name AS volunteer_name, v.photo_key AS volunteer_photo, v.busy_with, a.status AS assignment_status
         FROM needs n JOIN residents r ON r.id = n.resident_id
         LEFT JOIN assignments a ON a.need_id = n.id AND a.status IN ('offered', 'accepted')
         LEFT JOIN volunteers v ON v.id = a.volunteer_id
         WHERE n.status IN ('open', 'offered', 'assigned') AND coalesce(n.window_start, n.window_end) >= ? AND coalesce(n.window_start, n.window_end) < ?
           AND ${REAL_NEED.replaceAll("call_id", "n.call_id")}
         ORDER BY coalesce(n.window_start, n.window_end)`,
      )
      .all(start, end) as unknown as NeedRow[];
  };
  /** The note under a call: why it happens, or what to ask. */
  const callNote = (call: CallRow, tz: string, isLast: boolean) => {
    if (call.trigger === "retry") {
      const missed = db
        .prepare("SELECT coalesce(started_at, scheduled_for) AS at FROM calls WHERE resident_id = ? AND status = 'no_answer' AND scheduled_for < ? ORDER BY scheduled_for DESC LIMIT 1")
        .get(call.resident_id, call.scheduled_for) as { at: string } | undefined;
      return missed ? `No answer at ${clockLabel(missed.at, tz)}` : "Trying again";
    }
    if (call.trigger === "weather") return "Extra call for the cold snap";
    if (call.trigger === "callback") return "Asked to be called back";
    if (call.status === "in_progress" || call.status === "completed") {
      const summary = db.prepare("SELECT summary FROM call_summaries WHERE call_id = ?").get(call.id) as { summary: string } | undefined;
      if (summary) return shortSummary(summary.summary);
    }
    const followUp = db
      .prepare(
        `SELECT s.follow_ups FROM call_summaries s JOIN calls c ON c.id = s.call_id
         WHERE s.resident_id = ? AND s.verified = 1 AND c.status = 'completed' AND c.scheduled_for < ? ORDER BY c.scheduled_for DESC LIMIT 1`,
      )
      .get(call.resident_id, call.scheduled_for) as { follow_ups: string } | undefined;
    const ask = json.parse<string[]>(followUp?.follow_ups ?? "[]", [])[0];
    if (ask) return ask;
    if (isLast) return "Last call of the day";
    const days = json.parse<string[]>((db.prepare("SELECT call_days FROM residents WHERE id = ?").get(call.resident_id) as { call_days: string }).call_days, []);
    return days.length === 1 ? "Weekly check-in" : "Regular check-in";
  };
  const needLine = (need: NeedRow) =>
    need.assignment_status === "accepted"
      ? `${need.volunteer_name?.split(" ")[0]} is on it`
      : need.assignment_status === "offered"
        ? `Suggested ${need.volunteer_name?.split(" ")[0]}, waiting for you to assign`
        : (need.match_note ?? "No student yet");
  const needTime = (need: NeedRow, tz: string) => (need.window_start ? clockLabel(need.window_start, tz) : need.window_end ? `By ${clockLabel(need.window_end, tz, true)}` : "");

  app.get("/api/schedule", async (request, reply) => {
    const query = dayQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "day must look like 2026-12-17" });
    const at = now();
    const tz = zone();
    const settings = readSettings(db);
    const today = localDate(at, tz);
    const forecast = latestForecast(db);
    const cold = isColdSnap(forecast, settings);

    const days = Array.from({ length: 7 }, (_, offset) => {
      const day = addDays(today, offset);
      const calls = callsOn(day, tz).filter((call) => call.trigger !== "retry");
      const needs = needsOn(day, tz).filter((need) => need.status !== "assigned" || offset > 0);
      const counts = [`${calls.length} call${calls.length === 1 ? "" : "s"}`, ...(needs.length && offset > 0 ? [`${needs.length} need${needs.length === 1 ? "" : "s"}`] : [])];
      return {
        date: iso(day),
        weekday: DAY_SHORT[weekdayIndex(day)],
        dayOfMonth: day.day,
        counts,
        tag: offset === 0 ? "Today" : calls.some((call) => call.trigger === "weather") ? "Cold snap" : null,
      };
    });

    const selected: Day = query.data.day ? (() => {
      const [year, month, day] = query.data.day!.split("-").map(Number) as [number, number, number];
      return { year, month, day };
    })() : today;
    const isToday = iso(selected) === iso(today);
    const nowIso = at.toISOString();

    const calls = callsOn(selected, tz);
    const finished = isToday ? calls.filter((call) => ["completed", "no_answer"].includes(call.status) && call.trigger !== "retry") : [];
    const upcoming = calls.filter((call) => !finished.includes(call));
    const nextScheduled = isToday && upcoming.find((call) => call.status === "scheduled" && call.scheduled_for > nowIso);
    const lastScheduled = [...upcoming].reverse().find((call) => call.trigger === "scheduled" && call.status === "scheduled");
    const items = [
      ...upcoming.map((call) => ({
        at: call.started_at ?? call.scheduled_for,
        kind: call.trigger === "retry" ? "retry" : "call",
        label: call.trigger === "retry" ? "Second try" : "Call",
        name: displayName(call),
        photoKey: call.photo_key,
        residentId: call.resident_id,
        note: callNote(call, tz, call === lastScheduled),
        status:
          call.status === "in_progress"
            ? { kind: "live", text: "Live now" }
            : call === nextScheduled
              ? { kind: "next", text: "Up next" }
              : call.status === "completed"
                ? { kind: "done", text: "Done" }
                : call.status === "no_answer"
                  ? { kind: "miss", text: "No answer" }
                  : null,
      })),
      ...needsOn(selected, tz)
        .filter((need) => need.status === "assigned")
        .map((need) => ({
          at: need.window_end ?? need.window_start ?? nowIso,
          kind: "task",
          label: "Need",
          name: `${need.volunteer_name?.split(" ")[0] ?? "A student"} \u2192 ${displayName(need)}`,
          photoKey: need.volunteer_photo,
          residentId: null,
          note: need.description,
          status: need.busy_with ? { kind: "done", text: "On the way" } : { kind: "next", text: "Taken" },
        })),
    ]
      .sort((a, b) => a.at.localeCompare(b.at))
      .map((item) => ({ ...item, time: clockLabel(item.at, tz) }));

    const finishedSummary = finished.length
      ? {
          span: `${clockLabel(finished[0]!.scheduled_for, tz).replace(/ [AP]M$/, "")}\u2013${clockLabel(finished.at(-1)!.scheduled_for, tz).replace(/ [AP]M$/, "")}`,
          count: finished.filter((call) => call.status === "completed").length,
          detail: [
            (() => {
              const n = (db
                .prepare(`SELECT count(*) AS n FROM needs WHERE call_id IN (${finished.map(() => "?").join(",")})`)
                .get(...finished.map((call) => call.id)) as { n: number }).n;
              return `${n} need${n === 1 ? "" : "s"} logged`;
            })(),
            ...(finished.some((call) => call.status === "no_answer") ? [`${finished.filter((call) => call.status === "no_answer").length} no answer`] : []),
          ].join(" \u00b7 "),
          calls: finished.map((call) => ({
            time: clockLabel(call.started_at ?? call.scheduled_for, tz),
            name: displayName(call),
            photoKey: call.photo_key,
            residentId: call.resident_id,
            note: call.status === "no_answer" ? "No answer" : callNote(call, tz, false),
          })),
        }
      : null;

    const following = addDays(selected, 1);
    const agenda = [
      ...needsOn(following, tz).map((need) => ({
        at: need.window_start ?? need.window_end ?? "",
        kind: "task",
        title: `${NEED_TITLE[need.type] ?? "Help"} for ${need.preferred_name}`,
        time: needTime(need, tz),
        line: needLine(need),
      })),
      ...callsOn(following, tz)
        .filter((call) => call.status === "scheduled")
        .map((call) => ({
          at: call.scheduled_for,
          kind: "call",
          title: `Call ${displayName(call)}`,
          time: clockLabel(call.scheduled_for, tz),
          line: callNote(call, tz, false),
        })),
    ].sort((a, b) => a.at.localeCompare(b.at));

    const times = (db.prepare("SELECT call_time FROM residents").all() as Array<{ call_time: string }>).map((row) => row.call_time).sort();
    const coldNight = forecast ? new Date(`${forecast.coldestNight}T12:00:00Z`) : null;
    const extraCount = (db.prepare("SELECT count(DISTINCT resident_id) AS n FROM calls WHERE trigger = 'weather' AND status = 'scheduled' AND scheduled_for > ?").get(nowIso) as { n: number }).n;

    return {
      days,
      selected: {
        date: iso(selected),
        title: isToday ? `${localParts(at, tz).hour >= 17 ? "Tonight" : "Today"}, ${DAY_LONG[weekdayIndex(selected)]}` : `${DAY_LONG[weekdayIndex(selected)]}, ${MONTH[selected.month - 1]} ${selected.day}`,
        finished: finishedSummary,
        items,
      },
      following: { title: `${DAY_LONG[weekdayIndex(following)]}, ${MONTH[following.month - 1]} ${following.day}`, items: agenda },
      notice:
        cold && forecast && coldNight
          ? `Cold snap ${DAY_LONG[coldNight.getUTCDay()]} night, ${minus(forecast.minNext48hC)}\u00b0C. Porchlight added a ${DAY_LONG[(coldNight.getUTCDay() + 1) % 7]} call for ${extraCount} neighbors who live alone.`
          : null,
      rules: [
        { icon: "clock", text: times.length ? `Calls go out between ${hhmmLabel(times[0]!)} and ${hhmmLabel(times.at(-1)!)}, at each neighbor\u2019s usual time.` : "Each neighbor is called at their usual time." },
        {
          icon: "refresh",
          text: `No answer: Porchlight tries again ${settings.retry.delayMinutes % 60 === 0 ? `${settings.retry.delayMinutes / 60} hour${settings.retry.delayMinutes === 60 ? "" : "s"}` : `${settings.retry.delayMinutes} minutes`} later, up to ${settings.retry.maxRetries} time${settings.retry.maxRetries === 1 ? "" : "s"}.`,
        },
        { icon: "snowflake", text: `Low below ${minus(settings.weather.coldLimitC)}\u00b0C: one extra call the next day for neighbors who live alone and need closer contact.` },
      ],
    };
  });

  /** Books a one-off call. It is placed at that time only when automatic dialling is on. */
  app.post("/api/schedule/calls", async (request, reply) => {
    const body = addBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Pick a neighbor and a time" });
    const tz = zone();
    if (!db.prepare("SELECT 1 FROM residents WHERE id = ?").get(body.data.residentId)) return reply.code(404).send({ error: "Unknown neighbor" });
    const [date, time] = body.data.at.split("T") as [string, string];
    const [year, month, day] = date.split("-").map(Number) as [number, number, number];
    const at = zonedToUtc(year, month, day, time, tz);
    if (at <= now()) return reply.code(400).send({ error: "Pick a time that has not passed" });
    const id = `c-${randomUUID()}`;
    db.prepare("INSERT INTO calls (id, resident_id, channel, trigger, status, scheduled_for) VALUES (?, ?, 'phone', 'manual', 'scheduled', ?)").run(id, body.data.residentId, at.toISOString());
    return { id };
  });
}
