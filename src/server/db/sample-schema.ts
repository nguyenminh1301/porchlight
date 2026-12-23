import { z } from "zod";

/**
 * Format of seed/sample.json. Every date is a day offset from Day 0 (the demo Thursday) plus a
 * local clock time in the club's time zone, so the data can be shifted to the current week.
 */
const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM, 24-hour");
const weekday = z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
const moment = z.object({ day: z.number().int(), time: localTime });

export const needTypes = ["groceries", "meal", "snow", "repair", "ride", "visit", "errand", "tech", "phone", "warmth", "other"] as const;
export const urgencies = ["low", "normal", "high", "urgent"] as const;
export const moods = ["good", "fair", "low", "calm"] as const;

export const sampleSchema = z.object({
  club: z.object({
    id: z.string(),
    name: z.string(),
    coordinatorName: z.string(),
    coordinatorPhone: z.string(),
    timezone: z.string(),
    lat: z.number(),
    lng: z.number(),
  }),
  residents: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z]+$/),
        name: z.string(),
        preferredName: z.string(),
        age: z.number().int(),
        address: z.string(),
        area: z.string(),
        livesAlone: z.boolean(),
        livingWith: z.string().optional(),
        phone: z.string(),
        callDays: z.array(weekday).min(1),
        callTime: localTime,
        photoKey: z.string().optional(),
        consent: z.object({ day: z.number().int(), by: z.string() }),
        emergencyContact: z.object({ name: z.string(), relation: z.string(), phone: z.string() }).optional(),
        coordinatorFacts: z.array(z.object({ text: z.string(), addedBy: z.string() })).default([]),
        agentNotes: z.string().optional(),
        /** A few words a coordinator would use to describe them, e.g. "likes hockey". */
        tagline: z.string().max(40).optional(),
        /** Metres from the club point, to place the resident on the map. */
        offset: z.object({ northM: z.number(), eastM: z.number() }),
      }),
    )
    .min(1),
  volunteers: z.array(
    z.object({
      id: z.string().regex(/^[a-z]+$/),
      name: z.string(),
      yearLabel: z.string(),
      studyLabel: z.string(),
      phone: z.string(),
      skills: z.array(z.enum(["meals", "visits", "errands", "snow", "repairs", "groceries", "tech", "rides"])),
      hasCar: z.boolean(),
      photoKey: z.string().optional(),
      onShiftDay0: z.boolean(),
      /** On Day 0: free until this time, or busy with a task. */
      freeUntil: localTime.optional(),
      busyWith: z.string().optional(),
      backOn: weekday.optional(),
      /** Weekly free windows, local time. */
      availability: z.array(z.object({ day: weekday, from: localTime, to: localTime })),
      offset: z.object({ northM: z.number(), eastM: z.number() }),
    }),
  ),
  calls: z.array(
    z.object({
      resident: z.string(),
      day: z.number().int(),
      time: localTime,
      durationMin: z.number().nonnegative().optional(),
      status: z.enum(["completed", "no_answer", "in_progress", "scheduled"]),
      trigger: z.enum(["scheduled", "manual", "weather", "callback", "retry"]).default("scheduled"),
      mood: z.enum(moods).optional(),
      urgency: z.enum(["none", ...urgencies]).optional(),
      summary: z.string().optional(),
      followUps: z.array(z.string()).default([]),
      facts: z.array(z.string()).default([]),
      risks: z.array(z.string()).max(3).default([]),
      transcript: z
        .array(
          z.object({
            time: localTime,
            speaker: z.enum(["agent", "resident", "event"]),
            text: z.string(),
            icon: z.string().optional(),
            tone: z.enum(["red", "pine"]).optional(),
          }),
        )
        .default([]),
      checkins: z.array(z.object({ slot: z.string(), value: z.string() })).default([]),
    }),
  ),
  needs: z.array(
    z.object({
      id: z.string(),
      resident: z.string(),
      type: z.enum(needTypes),
      description: z.string(),
      urgency: z.enum(urgencies),
      createdAt: moment,
      windowStart: moment.optional(),
      windowEnd: moment,
      status: z.enum(["open", "offered", "assigned", "done", "cancelled"]),
      pair: z.boolean().default(false),
      assignment: z
        .object({
          volunteer: z.string(),
          partner: z.string().optional(),
          status: z.enum(["offered", "accepted", "completed"]),
          offeredAt: moment,
          respondedAt: moment.optional(),
          completedAt: moment.optional(),
          hours: z.number().optional(),
          partnerHours: z.number().optional(),
          reasons: z.array(z.string()).default([]),
        })
        .optional(),
      matchNote: z.string().optional(),
    }),
  ),
  sms: z.array(z.object({ volunteer: z.string(), need: z.string(), direction: z.enum(["out", "in"]), body: z.string(), at: moment })).default([]),
});

export type SampleData = z.infer<typeof sampleSchema>;
