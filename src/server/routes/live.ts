import type { FastifyInstance } from "fastify";
import type { TranscriptLine } from "../calls/repository.js";
import { json, type Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { clockLabel, hhmmLabel, longDayLabel, relativeCallLabel } from "../db/time.js";
import type { LiveRegistry } from "../voice/live-registry.js";
import { currentPhoneCall } from "../calls/current.js";
import { displayName } from "./overview.js";

const SLOT_LABEL: Record<string, string> = { warmth: "Warmth", food: "Food", errands: "Errands", social: "Talking with people", mood: "Mood" };
const SLOT_ICON: Record<string, string> = { warmth: "thermometer", food: "basket", errands: "bag", social: "users", mood: "message" };
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export async function registerLiveRoutes(app: FastifyInstance, { db, now, live }: { db: Database; now: () => Date; live: LiveRegistry }): Promise<void> {
  app.get("/api/live", async () => {
    const at = now();
    const current = currentPhoneCall(db, (id) => live.get(id) !== undefined);
    const call = (current
      ? db
          .prepare(
            `SELECT c.id, c.resident_id, c.started_at, c.transcript, r.name, r.preferred_name, r.area_label, r.age, r.lives_alone, r.living_with, r.photo_key,
                    r.care_level, r.care_previous_level, r.care_changed_at, r.emergency_contact_name, cl.timezone
             FROM calls c JOIN residents r ON r.id = c.resident_id JOIN clubs cl ON cl.id = r.club_id WHERE c.id = ?`,
          )
          .get(current.id)
      : undefined) as
      | {
          id: string;
          resident_id: string;
          started_at: string;
          transcript: string;
          name: string;
          preferred_name: string;
          area_label: string;
          age: number | null;
          lives_alone: number;
          living_with: string | null;
          photo_key: string | null;
          care_level: string;
          care_previous_level: string | null;
          care_changed_at: string | null;
          emergency_contact_name: string | null;
          timezone: string;
        }
      | undefined;

    if (!call) {
      const club = db.prepare("SELECT timezone FROM clubs LIMIT 1").get() as { timezone: string };
      const next = db
        .prepare(
          `SELECT c.scheduled_for, r.name, r.preferred_name FROM calls c JOIN residents r ON r.id = c.resident_id
           WHERE c.channel = 'phone' AND c.status = 'scheduled' AND c.scheduled_for > ? ORDER BY c.scheduled_for LIMIT 1`,
        )
        .get(at.toISOString()) as { scheduled_for: string; name: string; preferred_name: string } | undefined;
      return { now: at.toISOString(), call: null, next: next ? { name: displayName(next), when: relativeCallLabel(next.scheduled_for, at, club.timezone) } : null };
    }

    const zone = call.timezone;
    const running = live.get(call.id);
    const lines: TranscriptLine[] = running ? running.lines : json.parse<TranscriptLine[]>(call.transcript, []);
    const transcript = lines
      .filter((line) => line.speaker !== "tool" && line.at <= at.toISOString())
      .map((line) => ({
        speaker: line.speaker === "agent" ? "agent" : line.speaker === "resident" ? "resident" : "event",
        time: clockLabel(line.at, zone),
        text: line.text,
        icon: line.icon ?? null,
        tone: line.tone ?? null,
      }));

    // What Porchlight noticed so far: needs, check-ins, and from the summary when there is one.
    const needs = db
      .prepare(
        `SELECT n.id, n.description, v.id AS volunteer_id, v.name AS volunteer_name, v.photo_key AS volunteer_photo, v.free_until, a.reasons, a.status AS assignment_status
         FROM needs n LEFT JOIN assignments a ON a.need_id = n.id AND a.status IN ('offered', 'accepted')
         LEFT JOIN volunteers v ON v.id = a.volunteer_id WHERE n.call_id = ? ORDER BY n.created_at`,
      )
      .all(call.id) as Array<{
      id: string;
      description: string;
      volunteer_id: string | null;
      volunteer_name: string | null;
      volunteer_photo: string | null;
      free_until: string | null;
      reasons: string | null;
      assignment_status: string | null;
    }>;
    const checkins = db.prepare("SELECT slot, value FROM call_checkins WHERE call_id = ? ORDER BY id").all(call.id) as Array<{ slot: string; value: string }>;
    const summary = db.prepare("SELECT risks, mood FROM call_summaries WHERE call_id = ?").get(call.id) as { risks: string; mood: string | null } | undefined;
    const noticed = [
      ...needs.map((need) => ({ icon: "list-checks", label: "Need", text: need.description })),
      ...json.parse<string[]>(summary?.risks ?? "[]", []).slice(0, 1).map(() => ({
        icon: "alert",
        label: "Risk",
        text: capitalize(json.parse<string[]>(summary!.risks, []).map((risk) => risk.toLowerCase()).join(", ")),
      })),
      ...checkins.filter((item) => item.slot !== "errands" || needs.length === 0).map((item) => ({ icon: SLOT_ICON[item.slot] ?? "check", label: SLOT_LABEL[item.slot] ?? item.slot, text: capitalize(item.value) })),
      ...(summary?.mood ? [{ icon: "message", label: "Mood", text: capitalize(summary.mood) }] : []),
    ];
    const changedDuringCall = call.care_changed_at && call.care_previous_level && call.care_changed_at >= call.started_at;

    const helpNeed = needs.find((need) => need.volunteer_id);
    const emergency = db.prepare("SELECT message FROM alerts WHERE call_id = ? AND kind = 'emergency' ORDER BY created_at DESC LIMIT 1").get(call.id) as
      | { message: string }
      | undefined;
    const settings = readSettings(db);

    return {
      now: at.toISOString(),
      call: {
        id: call.id,
        startedAt: call.started_at,
        sample: current!.sample,
        frozenSeconds: current!.frozenSeconds,
        startedLabel: clockLabel(call.started_at, zone),
        dayLabel: longDayLabel(call.started_at, zone),
        resident: {
          id: call.resident_id,
          name: displayName(call),
          preferredName: call.preferred_name,
          photoKey: call.photo_key,
          line: [call.area_label, call.age ? String(call.age) : null, call.lives_alone ? "lives alone" : call.living_with ? `lives with ${call.living_with}` : null]
            .filter(Boolean)
            .join(" \u00b7 "),
        },
        transcript,
        speaking: running?.speaking.trim() || null,
        safety: emergency
          ? { heard: true, text: emergency.message }
          : {
              heard: false,
              text: `If ${call.preferred_name} mentions ${settings.emergencyPhrases.length ? "a fall, chest pain or trouble breathing" : "an emergency"}, Porchlight tells them to call 911 and alerts you right away.`,
            },
        noticed,
        careChange: changedDuringCall ? { from: call.care_previous_level, to: call.care_level } : null,
        helper: helpNeed
          ? {
              needId: helpNeed.id,
              volunteerId: helpNeed.volunteer_id,
              name: helpNeed.volunteer_name,
              photoKey: helpNeed.volunteer_photo,
              line: [
                json.parse<string[]>(helpNeed.reasons ?? "[]", []).find((reason) => reason.endsWith("mi away")),
                helpNeed.free_until ? `free until ${hhmmLabel(helpNeed.free_until, true)}` : null,
              ]
                .filter(Boolean)
                .join(" \u00b7 "),
              accepted: helpNeed.assignment_status === "accepted",
            }
          : null,
      },
      next: null,
    };
  });
}
