import { REAL_NEED } from "../calls/repository.js";
import { json, type Database } from "../db/database.js";
import type { Settings } from "../db/settings.js";
import { localDate, localParts } from "../db/time.js";
import type { Forecast } from "../weather/forecast.js";
import { isColdSnap } from "../weather/state.js";

export type CareLevel = "green" | "yellow" | "red";

export interface CareFactor {
  key: "missedCalls" | "overdueNeeds" | "noVisit" | "lowMood" | "cold" | "alerts" | "riskHeard";
  label: string;
  points: number;
  /** Plain words for the coordinator, such as "No answer at 6:05 PM". */
  detail: string;
}

export interface CareAssessment {
  level: CareLevel;
  points: number;
  factors: CareFactor[];
}

function clock(iso: string, timeZone: string): string {
  const parts = localParts(new Date(iso), timeZone);
  return `${((parts.hour + 11) % 12) + 1}:${String(parts.minute).padStart(2, "0")} ${parts.hour < 12 ? "AM" : "PM"}`;
}

function daysBetween(from: Date, to: Date, timeZone: string): number {
  const a = localDate(from, timeZone);
  const b = localDate(to, timeZone);
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);
}

/** Rule-based care level: every point comes from a factor the coordinator can see. */
export function assessCare(db: Database, residentId: string, settings: Settings, now: Date, forecast: Forecast | null): CareAssessment {
  const care = settings.care;
  const { timezone } = db.prepare("SELECT c.timezone FROM residents r JOIN clubs c ON c.id = r.club_id WHERE r.id = ?").get(residentId) as {
    timezone: string;
  };
  const factors: CareFactor[] = [];

  // Missed calls in a row, counted back from the latest finished or missed call.
  const recent = db
    .prepare(
      `SELECT status, coalesce(started_at, scheduled_for) AS at FROM calls
       WHERE resident_id = ? AND channel = 'phone' AND status IN ('completed', 'no_answer') AND coalesce(started_at, scheduled_for) <= ?
       ORDER BY coalesce(started_at, scheduled_for) DESC LIMIT 10`,
    )
    .all(residentId, now.toISOString()) as Array<{ status: string; at: string }>;
  const missed = recent.findIndex((call) => call.status !== "no_answer");
  const missedCount = missed === -1 ? recent.length : missed;
  if (missedCount > 0) {
    factors.push({
      key: "missedCalls",
      label: missedCount === 1 ? "1 missed call" : `${missedCount} missed calls in a row`,
      points: missedCount * care.missedCall,
      detail: `No answer at ${clock(recent[0]!.at, timezone)}`,
    });
  }

  const overdue = db
    .prepare(`SELECT description FROM needs WHERE resident_id = ? AND status IN ('open', 'offered', 'assigned') AND window_end < ? AND ${REAL_NEED}`)
    .all(residentId, now.toISOString()) as Array<{ description: string }>;
  if (overdue.length) {
    factors.push({
      key: "overdueNeeds",
      label: overdue.length === 1 ? "1 need past its date" : `${overdue.length} needs past their date`,
      points: overdue.length * care.overdueNeed,
      detail: overdue.map((need) => need.description).join("; "),
    });
  }

  const lastVisit = db
    .prepare(
      `SELECT max(a.completed_at) AS at FROM assignments a JOIN needs n ON n.id = a.need_id
       WHERE n.resident_id = ? AND a.status = 'completed' AND a.completed_at <= ?`,
    )
    .get(residentId, now.toISOString()) as { at: string | null };
  const daysSinceVisit = lastVisit.at ? daysBetween(new Date(lastVisit.at), now, timezone) : Number.POSITIVE_INFINITY;
  if (daysSinceVisit > care.noVisitDays) {
    factors.push({
      key: "noVisit",
      label: `No student visit in ${care.noVisitDays} days`,
      points: care.noVisit,
      detail: lastVisit.at ? `Last visit ${daysSinceVisit} days ago` : "No student visit yet",
    });
  }

  const moods = db
    .prepare(
      `SELECT s.mood FROM call_summaries s JOIN calls c ON c.id = s.call_id
       WHERE s.resident_id = ? AND c.channel = 'phone' AND c.status IN ('completed', 'in_progress') AND coalesce(c.started_at, s.created_at) <= ?
       ORDER BY coalesce(c.started_at, s.created_at) DESC LIMIT ?`,
    )
    .all(residentId, now.toISOString(), care.lowMoodCalls) as Array<{ mood: string | null }>;
  if (moods.length === care.lowMoodCalls && moods.every((row) => row.mood === "low")) {
    factors.push({ key: "lowMood", label: `Low mood on ${care.lowMoodCalls} calls`, points: care.lowMood, detail: `Quieter on the last ${care.lowMoodCalls} calls` });
  }

  if (forecast && isColdSnap(forecast, settings)) {
    factors.push({ key: "cold", label: "Cold snap", points: care.cold, detail: `${String(forecast.minNext48hC).replace("-", "\u2212")} °C forecast overnight` });
  }

  const alerts = db
    .prepare("SELECT count(*) AS n FROM alerts WHERE resident_id = ? AND kind = 'emergency' AND acknowledged_at IS NULL")
    .get(residentId) as { n: number };
  if (alerts.n > 0) {
    factors.push({
      key: "alerts",
      label: alerts.n === 1 ? "Emergency alert not seen yet" : `${alerts.n} emergency alerts not seen yet`,
      points: alerts.n * care.unacknowledgedAlert,
      detail: "Open the alert to acknowledge it",
    });
  }

  // A verified risk in the latest call that has a summary.
  const latest = db
    .prepare(
      `SELECT s.risks, s.verified FROM call_summaries s JOIN calls c ON c.id = s.call_id
       WHERE s.resident_id = ? AND c.channel = 'phone' AND c.status IN ('completed', 'in_progress') AND coalesce(c.started_at, s.created_at) <= ?
       ORDER BY coalesce(c.started_at, s.created_at) DESC LIMIT 1`,
    )
    .get(residentId, now.toISOString()) as { risks: string; verified: number } | undefined;
  const risks = latest?.verified === 1 ? json.parse<string[]>(latest.risks, []) : [];
  if (risks.length) {
    const words = risks.map((risk, index) => (index === 0 ? risk : risk.charAt(0).toLowerCase() + risk.slice(1)));
    factors.push({ key: "riskHeard", label: "Risk heard on the call", points: care.riskHeard, detail: words.join(", ") });
  }

  const points = factors.reduce((sum, factor) => sum + factor.points, 0);
  const level: CareLevel = points >= care.redFrom ? "red" : points >= care.yellowFrom ? "yellow" : "green";
  return { level, points, factors: factors.sort((a, b) => b.points - a.points) };
}

/** Recomputes and stores every resident's level. Returns the residents whose level changed. */
export function refreshCareLevels(db: Database, settings: Settings, now: Date, forecast: Forecast | null): Array<{ residentId: string; from: CareLevel; to: CareLevel }> {
  const residents = db.prepare("SELECT id, care_level FROM residents").all() as Array<{ id: string; care_level: CareLevel }>;
  const update = db.prepare("UPDATE residents SET care_level = ?, care_points = ?, care_reasons = ? WHERE id = ?");
  const changedAt = db.prepare("UPDATE residents SET care_changed_at = ?, care_previous_level = ? WHERE id = ?");
  const changed: Array<{ residentId: string; from: CareLevel; to: CareLevel }> = [];
  for (const resident of residents) {
    const assessment = assessCare(db, resident.id, settings, now, forecast);
    update.run(assessment.level, assessment.points, JSON.stringify(assessment.factors), resident.id);
    if (assessment.level !== resident.care_level) {
      changedAt.run(now.toISOString(), resident.care_level, resident.id);
      changed.push({ residentId: resident.id, from: resident.care_level, to: assessment.level });
    }
  }
  return changed;
}
