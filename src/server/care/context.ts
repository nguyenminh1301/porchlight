import { json, type Database } from "../db/database.js";
import type { Settings } from "../db/settings.js";
import { isColdSnap, latestForecast } from "../weather/state.js";

export interface ResidentContext {
  residentId: string;
  name: string;
  preferredName: string;
  livesAlone: boolean;
  callDays: string[];
  callTime: string;
  timezone: string;
  clubName: string;
  /** Notes a coordinator wrote, such as "uses a cane outdoors". */
  coordinatorFacts: string[];
  /** Taken only from verified summaries. */
  recall: { followUp: string | null; facts: string[]; lastCallSummary: string | null };
  openNeeds: Array<{ type: string; description: string; status: string; windowEnd: string | null }>;
  checkinSlots: string[];
  /** Set during a cold snap; warmth then comes first in the check-in. */
  coldSnap: { nowC: number; lowC: number } | null;
}

interface ResidentRow {
  id: string;
  name: string;
  preferred_name: string;
  lives_alone: number;
  call_days: string;
  call_time: string;
  coordinator_facts: string;
  timezone: string;
  club_name: string;
}

interface SummaryRow {
  summary: string;
  follow_ups: string;
  facts: string;
}

export function residentExists(db: Database, residentId: string): boolean {
  return db.prepare("SELECT 1 FROM residents WHERE id = ?").get(residentId) !== undefined;
}

/** What the agent may know about a resident before a call. Unverified summaries are left out on purpose. */
export function getResidentContext(db: Database, residentId: string, settings: Settings): ResidentContext {
  const resident = db
    .prepare(
      `SELECT r.id, r.name, r.preferred_name, r.lives_alone, r.call_days, r.call_time, r.coordinator_facts,
              c.timezone, c.name AS club_name
       FROM residents r JOIN clubs c ON c.id = r.club_id WHERE r.id = ?`,
    )
    .get(residentId) as ResidentRow | undefined;
  if (!resident) throw new Error(`Unknown resident ${residentId}`);

  const summaries = db
    .prepare(
      `SELECT s.summary, s.follow_ups, s.facts FROM call_summaries s JOIN calls c ON c.id = s.call_id
       WHERE s.resident_id = ? AND s.verified = 1 AND c.status = 'completed'
       ORDER BY coalesce(c.started_at, s.created_at) DESC LIMIT ?`,
    )
    .all(residentId, settings.recallSummaries) as unknown as SummaryRow[];

  const latest = summaries[0];
  const facts = [...new Set(summaries.flatMap((row) => json.parse<string[]>(row.facts, [])))];
  const openNeeds = db
    .prepare(
      `SELECT type, description, status, window_end FROM needs
       WHERE resident_id = ? AND status IN ('open', 'offered', 'assigned') ORDER BY created_at`,
    )
    .all(residentId) as Array<{ type: string; description: string; status: string; window_end: string | null }>;

  const forecast = latestForecast(db);
  const cold = isColdSnap(forecast, settings);
  return {
    residentId: resident.id,
    name: resident.name,
    preferredName: resident.preferred_name,
    livesAlone: resident.lives_alone === 1,
    callDays: json.parse<string[]>(resident.call_days, []),
    callTime: resident.call_time,
    timezone: resident.timezone,
    clubName: resident.club_name,
    coordinatorFacts: json.parse<Array<{ text: string }>>(resident.coordinator_facts, []).map((fact) => fact.text),
    recall: {
      followUp: latest ? (json.parse<string[]>(latest.follow_ups, [])[0] ?? null) : null,
      facts,
      lastCallSummary: latest?.summary ?? null,
    },
    openNeeds: openNeeds.map((need) => ({ type: need.type, description: need.description, status: need.status, windowEnd: need.window_end })),
    checkinSlots: cold ? ["warmth", ...settings.checkinSlots.filter((slot) => slot !== "warmth")] : settings.checkinSlots,
    coldSnap: cold && forecast ? { nowC: forecast.nowC, lowC: forecast.minNext48hC } : null,
  };
}
