import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { transaction, type Database } from "../db/database.js";
import { readSettings, seedSettings, settingsSchema, updateSettings, type Settings } from "../db/settings.js";
import { hhmmLabel, monthDayLabel } from "../db/time.js";
import { SLOT_QUESTIONS } from "../voice/prompt.js";

export const TOPIC_LABELS: Record<string, string> = {
  warmth: "Warmth",
  food: "Food",
  errands: "Errands",
  social: "Talking with people",
  mood: "Mood",
};
const SAVED_KEY = "meta.savedAt";
const phrase = z.string().trim().min(2).max(40);
const care = settingsSchema.shape.care;
const weight = z.number().int().min(0).max(5);

/** What the dashboard may change. Each value has a sensible range, so a typo cannot switch a rule off. */
const changes = z
  .object({
    checkinSlots: z
      .array(z.enum(Object.keys(SLOT_QUESTIONS) as [string, ...string[]]))
      .min(1)
      .refine((slots) => new Set(slots).size === slots.length, "Each topic once"),
    emergencyPhrases: z
      .array(phrase)
      .min(3)
      .max(30)
      .refine((list) => new Set(list.map((item) => item.toLowerCase())).size === list.length, "Each phrase once"),
    chatCapTurns: z.number().int().min(2).max(20),
    retry: z.object({ delayMinutes: z.number().int().min(15).max(360), maxRetries: z.number().int().min(0).max(5) }),
    care: care.extend({
      yellowFrom: z.number().int().min(1).max(30),
      redFrom: z.number().int().min(2).max(40),
      noVisitDays: z.number().int().min(1).max(60),
      lowMoodCalls: z.number().int().min(1).max(10),
    }).refine((value) => value.redFrom > value.yellowFrom, "Red must start above yellow"),
    matching: z.object({
      skill: weight,
      distance: weight,
      availability: weight,
      continuity: weight,
      load: weight,
      offerTimeoutMinutes: z.number().int().min(5).max(240),
    }),
    weather: z.object({ coldLimitC: z.number().int().min(-40).max(10), extraCallMinAge: z.number().int().min(60).max(110) }),
    coordinatorPhone: z.string().trim().regex(/^\+?[\d\s().-]{7,20}$/, "Use a phone number"),
  })
  .partial()
  .strict();

export async function registerSettingsRoutes(app: FastifyInstance, { db, config, now }: { db: Database; config: Config; now: () => Date }): Promise<void> {
  const club = () => db.prepare("SELECT id, timezone, coordinator_phone FROM clubs LIMIT 1").get() as { id: string; timezone: string; coordinator_phone: string };

  const markSaved = () =>
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(SAVED_KEY, JSON.stringify(now().toISOString()));

  const view = () => {
    const settings = readSettings(db);
    const { timezone, coordinator_phone } = club();
    const times = (db.prepare("SELECT call_time FROM residents").all() as Array<{ call_time: string }>).map((row) => row.call_time).sort();
    const saved = db.prepare("SELECT value FROM settings WHERE key = ?").get(SAVED_KEY) as { value: string } | undefined;
    const showcase = config.LLM_PROFILE === "showcase";
    const deepseek = showcase && Boolean(config.DEEPSEEK_API_KEY);
    return {
      settings: {
        checkinSlots: settings.checkinSlots,
        emergencyPhrases: settings.emergencyPhrases,
        chatCapTurns: settings.chatCapTurns,
        retry: settings.retry,
        care: settings.care,
        matching: settings.matching,
        weather: settings.weather,
        coordinatorPhone: coordinator_phone,
      },
      topics: Object.keys(SLOT_QUESTIONS).map((key) => ({ key, label: TOPIC_LABELS[key] ?? key })),
      callWindow: times.length ? { from: hhmmLabel(times[0]!), to: hhmmLabel(times.at(-1)!) } : null,
      savedAt: saved ? monthDayLabel(JSON.parse(saved.value) as string, timezone) : null,
      weatherSource: config.WEATHER_SOURCE === "open-meteo" ? "Forecast from Open-Meteo for the club\u2019s area." : "Sample forecast for the demo.",
      ai: {
        profile: showcase ? "showcase" : "dev",
        models: {
          conversation: deepseek ? "DeepSeek" : "Gemini",
          summary: "Gemini",
          verification: deepseek ? "DeepSeek" : "Gemini",
        },
        backupSeconds: config.LLM_FIRST_TOKEN_BUDGET_MS / 1000,
        hasBackup: deepseek,
      },
    };
  };

  app.get("/api/settings", async () => view());

  app.put("/api/settings", async (request, reply) => {
    const body = changes.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? "Check the values" });
    const { coordinatorPhone, ...rules } = body.data;
    transaction(db, () => {
      if (Object.keys(rules).length) updateSettings(db, rules as Partial<Settings>);
      if (coordinatorPhone) db.prepare("UPDATE clubs SET coordinator_phone = ? WHERE id = ?").run(coordinatorPhone, club().id);
      markSaved();
    });
    return view();
  });

  /** Puts every rule back to the shipped defaults. The coordinator phone stays as it is. */
  app.post("/api/settings/reset", async () => {
    transaction(db, () => {
      seedSettings(db, true);
      markSaved();
    });
    return view();
  });
}

