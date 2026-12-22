import { z } from "zod";

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() !== "" ? value.trim() : undefined));

const configSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("0.0.0.0"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  PUBLIC_BASE_URL: optionalString.pipe(z.url().optional()),

  DATABASE_PATH: z.string().default("data/porchlight.db"),
  /** Load the sample data when the database has no residents yet. */
  SEED_SAMPLE_DATA: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),

  LLM_PROFILE: z.enum(["dev", "showcase"]).default("dev"),
  LLM_FIRST_TOKEN_BUDGET_MS: z.coerce.number().int().positive().default(1200),
  /** Longest silence from the model before a turn is given up and the caller hears an apology. */
  LLM_REPLY_TIMEOUT_MS: z.coerce.number().int().positive().default(12_000),
  /** A model request that has not been answered after this long is sent once more; the first answer wins. */
  LLM_HEDGE_AFTER_MS: z.coerce.number().int().positive().default(2000),
  GEMINI_API_KEY: optionalString,
  // Flash-Lite answers fastest and thinks only when asked, which suits a live call.
  GEMINI_MODEL: z.string().default("gemini-flash-lite-latest"),
  GEMINI_REASONING_EFFORT: z.enum(["default", "minimal", "low", "medium", "high"]).default("default"),
  GEMINI_BASE_URL: z.url().default("https://generativelanguage.googleapis.com/v1beta/openai"),
  DEEPSEEK_API_KEY: optionalString,
  DEEPSEEK_MODEL: z.string().default("deepseek-chat"),
  DEEPSEEK_BASE_URL: z.url().default("https://api.deepseek.com"),

  TWILIO_ACCOUNT_SID: optionalString,
  TWILIO_AUTH_TOKEN: optionalString,
  TWILIO_PHONE_NUMBER: optionalString,
  /** Every outbound call goes to this number, whoever the resident is. */
  DEMO_DIAL_TO: optionalString,
  /** Coordinator password. When set, every dashboard change needs it as a bearer token; reading and the simulator stay open. */
  ADMIN_TOKEN: optionalString,
  /** Detect answering machines and leave a short generic message. Adds a few seconds before the greeting. */
  VOICEMAIL_DETECTION: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  /** Dial scheduled calls when they fall due. Off by default: every call rings DEMO_DIAL_TO and costs money. */
  AUTO_DIAL: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  /** "sample" replays the cold snap from the sample story; "open-meteo" uses the real forecast. */
  WEATHER_SOURCE: z.enum(["sample", "open-meteo"]).default("sample"),
  /** "day0" starts the clock at 7:14 PM on the sample story's Thursday, then lets it run. */
  DEMO_CLOCK: z.enum(["off", "day0"]).default("off"),
  /** Cap on browser simulator calls across all visitors, to bound model spend. */
  SIMULATOR_CALLS_PER_HOUR: z.coerce.number().int().nonnegative().default(60),
  MAX_CALLS_PER_HOUR: z.coerce.number().int().nonnegative().default(6),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid configuration: ${problems.join("; ")}`);
  }
  return parsed.data;
}
