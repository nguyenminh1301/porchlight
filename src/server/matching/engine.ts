import { json, type Database } from "../db/database.js";
import type { Settings } from "../db/settings.js";
import { localParts, type Weekday } from "../db/time.js";

/** Volunteer skills that can take each kind of need. A ride also needs a car. */
export const SKILLS_FOR_NEED: Record<string, string[]> = {
  groceries: ["groceries", "errands"],
  meal: ["meals"],
  snow: ["snow"],
  repair: ["repairs"],
  ride: ["rides"],
  visit: ["visits"],
  errand: ["errands", "groceries"],
  tech: ["tech"],
  phone: ["tech", "errands"],
  warmth: ["repairs", "visits"],
  other: ["errands", "visits"],
};

export interface Candidate {
  volunteerId: string;
  name: string;
  score: number;
  distanceMi: number;
  reasons: string[];
}

interface NeedRow {
  id: string;
  resident_id: string;
  type: string;
  window_start: string | null;
  window_end: string | null;
  created_at: string;
  needs_pair: number;
  lat: number;
  lng: number;
  preferred_name: string;
  timezone: string;
}

interface VolunteerRow {
  id: string;
  name: string;
  skills: string;
  has_car: number;
  lat: number;
  lng: number;
  availability: string;
  busy_with: string | null;
  max_load: number;
  active: number;
}

export function distanceMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

type Window = { day: Weekday; from: string; to: string };

/** True when a weekly free window overlaps [from, to], walking day by day in the club's zone. */
export function freeDuring(windows: Window[], from: Date, to: Date, timeZone: string): Window | null {
  if (to <= from) return null;
  const hhmm = (date: Date) => {
    const parts = localParts(date, timeZone);
    return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
  };
  for (let t = from.getTime(), steps = 0; t <= to.getTime() && steps < 14; t += 24 * 3600 * 1000, steps += 1) {
    const dayStart = new Date(t);
    const weekday = localParts(dayStart, timeZone).weekday;
    const startClock = steps === 0 ? hhmm(from) : "00:00";
    const sameDayEnd = to.getTime() - t < 24 * 3600 * 1000 && localParts(to, timeZone).weekday === weekday;
    const endClock = sameDayEnd ? hhmm(to) : "23:59";
    const hit = windows.find((window) => window.day === weekday && window.from < endClock && window.to > startClock);
    if (hit) return hit;
  }
  return null;
}

function clock12(time: string): string {
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  return `${((hour + 11) % 12) + 1}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
}

const DAY_SHORT: Record<string, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

/**
 * Ranks volunteers for a need. Hard rules first (skill, a car for rides, free before the deadline,
 * not over their load, not already asked), then weighted points with human-readable reasons.
 */
export function rankCandidates(db: Database, needId: string, settings: Settings, now: Date, exclude: string[] = []): Candidate[] {
  const need = db
    .prepare(
      `SELECT n.id, n.resident_id, n.type, n.window_start, n.window_end, n.created_at, n.needs_pair,
              r.lat, r.lng, r.preferred_name, c.timezone
       FROM needs n JOIN residents r ON r.id = n.resident_id JOIN clubs c ON c.id = r.club_id WHERE n.id = ?`,
    )
    .get(needId) as NeedRow | undefined;
  if (!need) return [];

  const alreadyAsked = new Set([
    ...exclude,
    ...(db.prepare("SELECT volunteer_id FROM assignments WHERE need_id = ?").all(needId) as Array<{ volunteer_id: string }>).map((row) => row.volunteer_id),
  ]);
  const volunteers = db.prepare("SELECT * FROM volunteers WHERE active = 1").all() as unknown as VolunteerRow[];
  const wanted = SKILLS_FOR_NEED[need.type] ?? SKILLS_FOR_NEED.other!;
  const windowFrom = new Date(Math.max(now.getTime(), Date.parse(need.window_start ?? need.created_at)));
  const windowTo = need.window_end ? new Date(need.window_end) : new Date(windowFrom.getTime() + 24 * 3600 * 1000);
  const w = settings.matching;

  const candidates: Candidate[] = [];
  for (const volunteer of volunteers) {
    if (alreadyAsked.has(volunteer.id) || volunteer.busy_with) continue;
    const skills = json.parse<string[]>(volunteer.skills, []);
    const matchingSkill = wanted.find((skill) => skills.includes(skill));
    if (!matchingSkill) continue;
    if (need.type === "ride" && volunteer.has_car !== 1) continue;
    const free = freeDuring(json.parse<Window[]>(volunteer.availability, []), windowFrom, windowTo, need.timezone);
    if (!free) continue;
    const load = (
      db.prepare("SELECT count(*) AS n FROM assignments WHERE (volunteer_id = ? OR partner_id = ?) AND status IN ('offered', 'accepted')").get(volunteer.id, volunteer.id) as {
        n: number;
      }
    ).n;
    if (load >= volunteer.max_load) continue;

    const miles = distanceMiles(need, volunteer);
    const sameKind = (
      db
        .prepare("SELECT count(*) AS n FROM assignments a JOIN needs n ON n.id = a.need_id WHERE (a.volunteer_id = ? OR a.partner_id = ?) AND a.status = 'completed' AND n.type = ?")
        .get(volunteer.id, volunteer.id, need.type) as { n: number }
    ).n;
    const visitedBefore = (
      db
        .prepare("SELECT count(*) AS n FROM assignments a JOIN needs n ON n.id = a.need_id WHERE (a.volunteer_id = ? OR a.partner_id = ?) AND a.status = 'completed' AND n.resident_id = ?")
        .get(volunteer.id, volunteer.id, need.resident_id) as { n: number }
    ).n;

    // Spread the work: students without a finished job in the last 30 days get a small lift.
    const recent = (
      db
        .prepare("SELECT count(*) AS n FROM assignments WHERE (volunteer_id = ? OR partner_id = ?) AND status = 'completed' AND completed_at >= ?")
        .get(volunteer.id, volunteer.id, new Date(now.getTime() - 30 * 86_400_000).toISOString()) as { n: number }
    ).n;
    const score =
      (recent === 0 ? w.load * 0.5 : 0) +
      w.skill * 1 +
      w.availability * 1 +
      w.distance * Math.max(0, 1 - miles / 2) +
      w.continuity * (visitedBefore > 0 ? 1 : 0) +
      w.load * (1 - load / Math.max(1, volunteer.max_load));

    const reasons = [`${miles.toFixed(1)} mi away`, `Free ${DAY_SHORT[free.day]} until ${clock12(free.to)}`];
    if (sameKind > 0) reasons.push(`Has done ${sameKind} ${need.type} job${sameKind === 1 ? "" : "s"}`);
    if (visitedBefore > 0) reasons.push(`Has helped ${need.preferred_name} before`);
    if (need.type === "ride") reasons.push("Has a car");
    if (recent === 0) reasons.push("No job yet this month");
    candidates.push({ volunteerId: volunteer.id, name: volunteer.name, score: Math.round(score * 100) / 100, distanceMi: Math.round(miles * 10) / 10, reasons });
  }
  return candidates.sort((a, b) => b.score - a.score || a.distanceMi - b.distanceMi);
}
