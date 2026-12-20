import { randomUUID } from "node:crypto";
import { json, type Database } from "../db/database.js";
import type { Settings } from "../db/settings.js";
import { addDays, localDate, weekdayOf, zonedToUtc } from "../db/time.js";
import type { Forecast } from "../weather/forecast.js";
import { isColdSnap } from "../weather/state.js";

interface ResidentRow {
  id: string;
  age: number | null;
  lives_alone: number;
  call_days: string;
  call_time: string;
  care_level: string;
  care_points: number;
  timezone: string;
}

function residents(db: Database): ResidentRow[] {
  return db
    .prepare(
      `SELECT r.id, r.age, r.lives_alone, r.call_days, r.call_time, r.care_level, r.care_points, c.timezone
       FROM residents r JOIN clubs c ON c.id = r.club_id`,
    )
    .all() as unknown as ResidentRow[];
}

function hasCallOn(db: Database, residentId: string, from: Date, to: Date): boolean {
  return (
    db
      .prepare("SELECT 1 FROM calls WHERE resident_id = ? AND channel = 'phone' AND scheduled_for >= ? AND scheduled_for < ? LIMIT 1")
      .get(residentId, from.toISOString(), to.toISOString()) !== undefined
  );
}

function insertScheduled(db: Database, residentId: string, trigger: "scheduled" | "weather", at: Date): void {
  db.prepare("INSERT INTO calls (id, resident_id, channel, trigger, status, scheduled_for) VALUES (?, ?, 'phone', ?, 'scheduled', ?)").run(
    `c-${randomUUID()}`,
    residentId,
    trigger,
    at.toISOString(),
  );
}

/** Books each resident's regular calls for the next few days. Safe to run again: existing days are left alone. */
export function planRegularCalls(db: Database, now: Date, horizonDays = 7): number {
  let added = 0;
  for (const resident of residents(db)) {
    const days = json.parse<string[]>(resident.call_days, []);
    for (let offset = 0; offset < horizonDays; offset += 1) {
      const date = localDate(now, resident.timezone, offset);
      if (!days.includes(weekdayOf(date))) continue;
      const at = zonedToUtc(date.year, date.month, date.day, resident.call_time, resident.timezone);
      if (at <= now) continue;
      const dayStart = zonedToUtc(date.year, date.month, date.day, "00:00", resident.timezone);
      const next = addDays(date, 1);
      if (hasCallOn(db, resident.id, dayStart, zonedToUtc(next.year, next.month, next.day, "00:00", resident.timezone))) continue;
      insertScheduled(db, resident.id, "scheduled", at);
      added += 1;
    }
  }
  return added;
}

/** Who gets an extra call after a cold night: lives alone and needs closer contact, or is among the oldest. */
export function needsColdSnapCall(resident: { age: number | null; lives_alone: number; care_level: string }, settings: Settings): boolean {
  if (resident.lives_alone !== 1) return false;
  return resident.care_level !== "green" || (resident.age ?? 0) >= settings.weather.extraCallMinAge;
}

/**
 * During a cold snap, books an extra call the day after the coldest night for the residents
 * who need closer contact. Returns the residents who got one.
 */
export function planColdSnapCalls(db: Database, settings: Settings, forecast: Forecast | null, now: Date): string[] {
  if (!forecast || !isColdSnap(forecast, settings)) return [];
  const [year, month, day] = forecast.coldestNight.split("-").map(Number) as [number, number, number];
  const date = addDays({ year, month, day }, 1);
  const booked: string[] = [];
  for (const resident of residents(db)) {
    if (!needsColdSnapCall(resident, settings)) continue;
    const dayStart = zonedToUtc(date.year, date.month, date.day, "00:00", resident.timezone);
    const next = addDays(date, 1);
    const dayEnd = zonedToUtc(next.year, next.month, next.day, "00:00", resident.timezone);
    const already = db
      .prepare("SELECT 1 FROM calls WHERE resident_id = ? AND trigger = 'weather' AND scheduled_for >= ? AND scheduled_for < ?")
      .get(resident.id, dayStart.toISOString(), dayEnd.toISOString());
    if (already) continue;
    const at = zonedToUtc(date.year, date.month, date.day, resident.call_time, resident.timezone);
    if (at <= now) continue;
    insertScheduled(db, resident.id, "weather", at);
    booked.push(resident.id);
  }
  return booked;
}

export interface QueuedCall {
  callId: string;
  residentId: string;
  trigger: string;
  scheduledFor: string;
  careLevel: string;
  /** True when a cold snap moved this call ahead of its place by time. */
  movedUp: boolean;
}

const LEVEL_RANK: Record<string, number> = { red: 0, yellow: 1, green: 2 };

/**
 * The calls still to make today, in the order they should go. During a cold snap, residents who
 * need closer contact go first; otherwise the order is by time.
 */
export function callQueue(db: Database, settings: Settings, forecast: Forecast | null, now: Date, timeZone: string): QueuedCall[] {
  const today = localDate(now, timeZone);
  const next = addDays(today, 1);
  const rows = db
    .prepare(
      `SELECT c.id, c.resident_id, c.trigger, c.scheduled_for, r.care_level FROM calls c JOIN residents r ON r.id = c.resident_id
       WHERE c.channel = 'phone' AND c.status = 'scheduled' AND c.scheduled_for >= ? AND c.scheduled_for < ?
       ORDER BY c.scheduled_for, c.id`,
    )
    .all(
      zonedToUtc(today.year, today.month, today.day, "00:00", timeZone).toISOString(),
      zonedToUtc(next.year, next.month, next.day, "00:00", timeZone).toISOString(),
    ) as Array<{ id: string; resident_id: string; trigger: string; scheduled_for: string; care_level: string }>;
  const byTime = rows.map((row) => row.id);
  const cold = isColdSnap(forecast, settings);
  const ordered = cold
    ? [...rows].sort((a, b) => (LEVEL_RANK[a.care_level] ?? 2) - (LEVEL_RANK[b.care_level] ?? 2) || a.scheduled_for.localeCompare(b.scheduled_for))
    : rows;
  return ordered.map((row, index) => ({
    callId: row.id,
    residentId: row.resident_id,
    trigger: row.trigger,
    scheduledFor: row.scheduled_for,
    careLevel: row.care_level,
    movedUp: cold && byTime.indexOf(row.id) > index,
  }));
}
