import { readFileSync } from "node:fs";
import { transaction, type Database } from "./database.js";
import { sampleSchema, type SampleData } from "./sample-schema.js";
import { seedSettings } from "./settings.js";
import { addDays, demoDayZero, weekdayOf, zonedToUtc, type Weekday } from "./time.js";

const TABLES_IN_DELETE_ORDER = ["sms_log", "assignments", "alerts", "needs", "call_summaries", "call_checkins", "calls", "volunteers", "residents", "clubs"];

export function readSampleFile(path: string): SampleData {
  return sampleSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

export interface SeedOptions {
  /** Moment used to pick Day 0 (the most recent Thursday). Defaults to now. */
  now?: Date;
}

function toLatLng(lat: number, lng: number, offset: { northM: number; eastM: number }) {
  const metresPerDegree = 111_320;
  return {
    lat: lat + offset.northM / metresPerDegree,
    lng: lng + offset.eastM / (metresPerDegree * Math.cos((lat * Math.PI) / 180)),
  };
}

/** Replaces all demo rows with the sample data, shifted so Day 0 is this week's Thursday. */
export function loadSampleData(db: Database, sample: SampleData, { now = new Date() }: SeedOptions = {}): { dayZero: string } {
  const { club } = sample;
  const zone = club.timezone;
  const day0 = demoDayZero(now, zone);
  const at = (day: number, time: string) => {
    const date = addDays(day0, day);
    return zonedToUtc(date.year, date.month, date.day, time, zone).toISOString();
  };
  const residentsById = new Map(sample.residents.map((resident) => [resident.id, resident]));

  transaction(db, () => {
    for (const table of TABLES_IN_DELETE_ORDER) db.exec(`DELETE FROM ${table}`);
    seedSettings(db);

    db.prepare(
      "INSERT INTO clubs (id, name, coordinator_name, coordinator_phone, timezone, weather_lat, weather_lng) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(club.id, club.name, club.coordinatorName, club.coordinatorPhone, zone, club.lat, club.lng);

    const insertResident = db.prepare(`INSERT INTO residents (id, club_id, name, preferred_name, age, phone, address, area_label, lat, lng,
      lives_alone, living_with, photo_key, consent_at, consent_recorded_by, emergency_contact_name, emergency_contact_relation,
      emergency_contact_phone, call_days, call_time, coordinator_facts, agent_notes, tagline)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of sample.residents) {
      const point = toLatLng(club.lat, club.lng, r.offset);
      insertResident.run(
        r.id, club.id, r.name, r.preferredName, r.age, r.phone, r.address, r.area, point.lat, point.lng,
        r.livesAlone ? 1 : 0, r.livingWith ?? null, r.photoKey ?? null, at(r.consent.day, "12:00"), r.consent.by,
        r.emergencyContact?.name ?? null, r.emergencyContact?.relation ?? null, r.emergencyContact?.phone ?? null,
        JSON.stringify(r.callDays), r.callTime, JSON.stringify(r.coordinatorFacts), r.agentNotes ?? null, r.tagline ?? null,
      );
    }

    const insertVolunteer = db.prepare(`INSERT INTO volunteers (id, club_id, name, phone, year_label, study_label, photo_key, skills,
      has_car, lat, lng, availability, on_shift, free_until, busy_with, back_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const v of sample.volunteers) {
      const point = toLatLng(club.lat, club.lng, v.offset);
      insertVolunteer.run(
        v.id, club.id, v.name, v.phone, v.yearLabel, v.studyLabel, v.photoKey ?? null, JSON.stringify(v.skills),
        v.hasCar ? 1 : 0, point.lat, point.lng, JSON.stringify(v.availability), v.onShiftDay0 ? 1 : 0,
        v.freeUntil ?? null, v.busyWith ?? null, v.backOn ?? null,
      );
    }

    const insertCall = db.prepare(`INSERT INTO calls (id, resident_id, channel, trigger, status, scheduled_for, started_at, ended_at, duration_s, transcript)
      VALUES (?, ?, 'phone', ?, ?, ?, ?, ?, ?, ?)`);
    const insertSummary = db.prepare(`INSERT INTO call_summaries (call_id, resident_id, summary, checkin, follow_ups, facts, risks, mood, urgency,
      verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`);
    const insertCheckin = db.prepare("INSERT INTO call_checkins (call_id, slot, value, created_at) VALUES (?, ?, ?, ?)");
    const callIdsByResidentDay = new Map<string, string>();

    const addCall = (call: SampleData["calls"][number]) => {
      const id = `c-${call.resident}-${call.day}-${call.time.replace(":", "")}`;
      const scheduled = at(call.day, call.time);
      const started = call.status === "scheduled" ? null : scheduled;
      const durationS = call.durationMin ? Math.round(call.durationMin * 60) : null;
      const ended = started && durationS ? new Date(Date.parse(started) + durationS * 1000).toISOString() : null;
      const transcript = call.transcript.map((line) => ({ at: at(call.day, line.time), speaker: line.speaker, text: line.text, icon: line.icon, tone: line.tone }));
      insertCall.run(id, call.resident, call.trigger, call.status, scheduled, started, call.status === "completed" ? ended : null, durationS, JSON.stringify(transcript));
      if (call.status === "completed" || call.status === "in_progress") callIdsByResidentDay.set(`${call.resident}:${call.day}`, id);
      if (call.summary && call.status !== "scheduled") {
        const checkin = Object.fromEntries(call.checkins.map((item) => [item.slot, item.value]));
        insertSummary.run(id, call.resident, call.summary, JSON.stringify(checkin), JSON.stringify(call.followUps),
          JSON.stringify(call.facts), JSON.stringify(call.risks), call.mood ?? null, call.urgency ?? null, ended ?? scheduled);
      }
      for (const item of call.checkins) insertCheckin.run(id, item.slot, item.value, scheduled);
    };

    sample.calls.forEach(addCall);
    for (const call of generatedCalls(sample, day0)) addCall(call);

    const insertNeed = db.prepare(`INSERT INTO needs (id, resident_id, call_id, type, description, urgency, window_start, window_end, status,
      needs_pair, match_note, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertAssignment = db.prepare(`INSERT INTO assignments (id, need_id, volunteer_id, partner_id, status, reasons, offered_at,
      responded_at, completed_at, hours, partner_hours, times_out, hours_approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`);
    for (const need of sample.needs) {
      if (!residentsById.has(need.resident)) throw new Error(`Need ${need.id} names unknown resident ${need.resident}`);
      const completed = need.assignment?.completedAt ? at(need.assignment.completedAt.day, need.assignment.completedAt.time) : null;
      insertNeed.run(
        need.id, need.resident, callIdsByResidentDay.get(`${need.resident}:${need.createdAt.day}`) ?? null, need.type,
        need.description, need.urgency, need.windowStart ? at(need.windowStart.day, need.windowStart.time) : null,
        at(need.windowEnd.day, need.windowEnd.time), need.status, need.pair ? 1 : 0, need.matchNote ?? null,
        at(need.createdAt.day, need.createdAt.time), need.status === "done" ? completed : null,
      );
      const a = need.assignment;
      if (a) {
        insertAssignment.run(
          `a-${need.id}`, need.id, a.volunteer, a.partner ?? null, a.status, JSON.stringify(a.reasons),
          at(a.offeredAt.day, a.offeredAt.time), a.respondedAt ? at(a.respondedAt.day, a.respondedAt.time) : null,
          completed, a.hours ?? null, a.partnerHours ?? null,
          // The last few days' hours still wait for the coordinator, as on the Volunteers design.
          completed && a.completedAt && a.completedAt.day < -3 ? completed : null,
        );
      }
    }

    const insertSms = db.prepare("INSERT INTO sms_log (volunteer_id, assignment_id, direction, body, created_at) VALUES (?, ?, ?, ?, ?)");
    for (const sms of sample.sms) {
      const assignment = db.prepare("SELECT id FROM assignments WHERE need_id = ?").get(sms.need) as { id: string } | undefined;
      insertSms.run(sms.volunteer, assignment?.id ?? null, sms.direction, sms.body, at(sms.at.day, sms.at.time));
    }
  });

  const pad = (n: number) => String(n).padStart(2, "0");
  return { dayZero: `${day0.year}-${pad(day0.month)}-${pad(day0.day)}` };
}

/** Residents without hand-written calls get simple past calls, and a finished or scheduled call on Day 0. */
export function generatedCalls(sample: SampleData, day0: { year: number; month: number; day: number }): SampleData["calls"] {
  const scripted = new Set(sample.calls.map((call) => call.resident));
  const laterTonight = new Set(["gloria", "ed", "nell"]);
  const calls: SampleData["calls"] = [];
  for (const resident of sample.residents) {
    if (scripted.has(resident.id)) continue;
    const pastDays: number[] = [];
    for (let day = -1; day >= -14 && pastDays.length < (resident.callDays.length > 1 ? 2 : 1); day -= 1) {
      if (resident.callDays.includes(weekdayOf(addDays(day0, day)) as Weekday)) pastDays.push(day);
    }
    const fact = resident.agentNotes ? [resident.agentNotes] : [];
    for (const day of pastDays.reverse()) {
      calls.push({
        resident: resident.id, day, time: resident.callTime, durationMin: 8, status: "completed", trigger: "scheduled",
        mood: "good", urgency: "none", summary: "Friendly check-in. Doing well, nothing needed.", followUps: [], facts: fact, risks: [], transcript: [], checkins: [],
      });
    }
    if (laterTonight.has(resident.id)) {
      calls.push({ resident: resident.id, day: 0, time: resident.callTime, status: "scheduled", trigger: "scheduled", followUps: [], facts: [], risks: [], transcript: [], checkins: [] });
    } else {
      const time = resident.callTime > "19:10" ? "19:10" : resident.callTime;
      calls.push({
        resident: resident.id, day: 0, time, durationMin: 7, status: "completed", trigger: "scheduled",
        mood: "good", urgency: "none", summary: "Friendly check-in. Doing well, nothing needed.", followUps: [], facts: [], risks: [], transcript: [], checkins: [],
      });
    }
  }
  return calls;
}
