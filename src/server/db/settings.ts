import { z } from "zod";
import type { Database } from "./database.js";

/** Every tunable value in one place, seeded into the settings table and editable from the dashboard. */
export const settingsSchema = z.object({
  checkinSlots: z.array(z.string()),
  needTypes: z.array(z.string()),
  urgencyLevels: z.array(z.string()),
  emergencyPhrases: z.array(z.string()),
  /** Longer phrases that start like an emergency phrase but are not one, e.g. "I fell asleep". */
  emergencyExceptions: z.array(z.string()),
  chatCapTurns: z.number().int().positive(),
  recallSummaries: z.number().int().positive(),
  retry: z.object({ delayMinutes: z.number().int().positive(), maxRetries: z.number().int().nonnegative() }),
  care: z.object({
    missedCall: z.number(),
    overdueNeed: z.number(),
    noVisitDays: z.number().int().positive(),
    noVisit: z.number(),
    lowMoodCalls: z.number().int().positive(),
    lowMood: z.number(),
    cold: z.number(),
    unacknowledgedAlert: z.number(),
    riskHeard: z.number(),
    yellowFrom: z.number(),
    redFrom: z.number(),
  }),
  matching: z.object({
    skill: z.number(),
    distance: z.number(),
    availability: z.number(),
    continuity: z.number(),
    load: z.number(),
    offerTimeoutMinutes: z.number().int().positive(),
  }),
  weather: z.object({
    coldLimitC: z.number(),
    extraCallMinAge: z.number().int().positive(),
  }),
});

export type Settings = z.infer<typeof settingsSchema>;

export const defaultSettings: Settings = {
  checkinSlots: ["warmth", "food", "errands", "social", "mood"],
  needTypes: ["groceries", "meal", "snow", "repair", "ride", "visit", "errand", "tech", "phone", "warmth", "other"],
  urgencyLevels: ["low", "normal", "high", "urgent"],
  emergencyPhrases: [
    "I fell",
    "I've fallen",
    "I can't get up",
    "I can't breathe",
    "chest pain",
    "there's a fire",
    "I smell gas",
    "call an ambulance",
    "I'm hurt",
    "I hurt myself",
    "I hit my head",
    "I'm bleeding",
    "I'm on the floor",
    "I'm on the ground",
  ],
  emergencyExceptions: ["I fell asleep", "I fell in love", "I fell behind", "I fell for", "I fell off to sleep"],
  chatCapTurns: 6,
  recallSummaries: 3,
  retry: { delayMinutes: 120, maxRetries: 2 },
  care: {
    missedCall: 3,
    overdueNeed: 2,
    noVisitDays: 14,
    noVisit: 1,
    lowMoodCalls: 2,
    lowMood: 2,
    cold: 2,
    unacknowledgedAlert: 4,
    riskHeard: 6,
    yellowFrom: 4,
    redFrom: 8,
  },
  matching: { skill: 3, distance: 2, availability: 3, continuity: 1, load: 1, offerTimeoutMinutes: 20 },
  weather: { coldLimitC: -10, extraCallMinAge: 88 },
};

const keys = Object.keys(defaultSettings) as Array<keyof Settings>;

export function seedSettings(db: Database, overwrite = false): void {
  const statement = db.prepare(
    overwrite
      ? "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      : "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
  );
  for (const key of keys) statement.run(key, JSON.stringify(defaultSettings[key]));
}

export function readSettings(db: Database): Settings {
  const rows = db.prepare("SELECT key, value FROM settings").all() as Array<{ key: string; value: string }>;
  const stored: Record<string, unknown> = {};
  for (const row of rows) stored[row.key] = JSON.parse(row.value);
  return settingsSchema.parse({ ...defaultSettings, ...stored });
}

export function updateSettings(db: Database, changes: Partial<Settings>): Settings {
  const next = settingsSchema.parse({ ...readSettings(db), ...changes });
  const statement = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  for (const key of Object.keys(changes) as Array<keyof Settings>) statement.run(key, JSON.stringify(next[key]));
  return next;
}
