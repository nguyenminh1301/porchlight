import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getResidentContext } from "../care/context.js";
import type { Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { localParts, zonedToUtc } from "../db/time.js";
import { createCall } from "../calls/repository.js";
import type { ToolDefinition } from "../llm/types.js";
import { END_CALL_TOOL } from "./prompt.js";

export interface ToolOutcome {
  /** What the model sees as the tool result. */
  result: string;
  /** Set when the tool ends the call. */
  endReason?: string;
  /** Set when the tool logged a need for the volunteers. */
  needId?: string;
}

export interface SessionToolbox {
  definitions: ToolDefinition[];
  execute(name: string, rawArguments: string): Promise<ToolOutcome>;
}

/** The toolbox for tests and for a session with no resident record: it can only end the call. */
export const endOnlyToolbox: SessionToolbox = {
  definitions: [END_CALL_TOOL],
  async execute(name, rawArguments) {
    if (name !== END_CALL_TOOL.name) return { result: `Unknown tool ${name}.` };
    return { result: "Call ending.", endReason: parseJson(rawArguments, z.object({ reason: z.string() }))?.reason ?? "done" };
  },
};

function parseJson<T>(raw: string, schema: z.ZodType<T>): T | undefined {
  try {
    const parsed = schema.safeParse(JSON.parse(raw || "{}"));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/);

/** Converts "YYYY-MM-DD HH:MM" in the club's zone to an ISO instant. */
export function localToIso(value: string, timeZone: string): string {
  const [date, time] = value.replace(" ", "T").split("T") as [string, string];
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return zonedToUtc(year, month, day, time, timeZone).toISOString();
}

/** Describes "now" in the club's zone, for the prompt. */
export function describeNow(now: Date, timeZone: string): string {
  const parts = localParts(now, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(now);
  return `${weekday} ${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

export function callToolbox(options: {
  db: Database;
  callId: string;
  residentId: string;
  timezone: string;
  now?: () => Date;
  /** Raises an urgent coordinator alert. */
  escalateUrgent?: (reason: string) => Promise<void>;
}): SessionToolbox {
  const { db, callId, residentId, timezone, now = () => new Date(), escalateUrgent } = options;
  const settings = readSettings(db);

  const definitions: ToolDefinition[] = [
    {
      name: "get_resident_context",
      description: "Read the resident's profile, what you remember from earlier calls, and their open requests.",
      parameters: { type: "object", properties: {} },
    },
    {
      name: "log_checkin",
      description: "Record the resident's answer for one check-in topic.",
      parameters: {
        type: "object",
        properties: {
          slot: { type: "string", enum: settings.checkinSlots },
          value: { type: "string", description: "Short answer in a few words, e.g. 'warm enough' or 'low on milk'" },
          note: { type: "string" },
        },
        required: ["slot", "value"],
      },
    },
    {
      name: "create_need",
      description: "Create a request for the student volunteers, after confirming what, when and how urgent.",
      parameters: {
        type: "object",
        properties: {
          type: { type: "string", enum: settings.needTypes },
          description: { type: "string", description: "Short task a student can act on, e.g. 'Salt and shovel the porch steps'" },
          urgency: { type: "string", enum: settings.urgencyLevels },
          window_start: { type: "string", description: "Local time YYYY-MM-DD HH:MM, if the resident gave one" },
          window_end: { type: "string", description: "Local time YYYY-MM-DD HH:MM by which it should be done" },
        },
        required: ["type", "description", "urgency"],
      },
    },
    {
      name: "schedule_callback",
      description:
        "Arrange another call, only for a day and time the resident said themselves. Never pick a time for them, and never use it because they said goodbye.",
      parameters: {
        type: "object",
        properties: { when: { type: "string", description: "Local time YYYY-MM-DD HH:MM" } },
        required: ["when"],
      },
    },
    {
      name: "escalate_urgent",
      description:
        "Alert the club coordinator right away about something urgent that is not a 911 emergency, such as no heat in freezing weather or no food at all.",
      parameters: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] },
    },
    END_CALL_TOOL,
  ];

  async function execute(name: string, rawArguments: string): Promise<ToolOutcome> {
    switch (name) {
      case "get_resident_context":
        return { result: JSON.stringify(getResidentContext(db, residentId, settings)) };
      case "log_checkin": {
        const args = parseJson(rawArguments, z.object({ slot: z.string(), value: z.string().min(1), note: z.string().optional() }));
        if (!args || !settings.checkinSlots.includes(args.slot)) return { result: "Not saved: unknown topic." };
        db.prepare("INSERT INTO call_checkins (call_id, slot, value, note, created_at) VALUES (?, ?, ?, ?, ?)").run(
          callId, args.slot, args.value, args.note ?? null, now().toISOString(),
        );
        return { result: `Saved ${args.slot}.` };
      }
      case "create_need": {
        const args = parseJson(
          rawArguments,
          z.object({
            type: z.string(),
            description: z.string().min(3).max(200),
            urgency: z.string(),
            window_start: localDateTime.optional(),
            window_end: localDateTime.optional(),
          }),
        );
        if (!args) return { result: "Not saved: the request was incomplete." };
        const type = settings.needTypes.includes(args.type) ? args.type : "other";
        const urgency = settings.urgencyLevels.includes(args.urgency) ? args.urgency : "normal";
        const windowEnd = args.window_end
          ? localToIso(args.window_end, timezone)
          : new Date(now().getTime() + 24 * 60 * 60 * 1000).toISOString();
        const id = `n-${randomUUID()}`;
        db.prepare(
          `INSERT INTO needs (id, resident_id, call_id, type, description, urgency, window_start, window_end, status, needs_pair, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
        ).run(
          id, residentId, callId, type, args.description, urgency,
          args.window_start ? localToIso(args.window_start, timezone) : null, windowEnd, type === "visit" ? 1 : 0, now().toISOString(),
        );
        return { result: "Request saved. The club will find a student and confirm; do not promise a specific person or time.", needId: id };
      }
      case "schedule_callback": {
        const args = parseJson(rawArguments, z.object({ when: localDateTime }));
        if (!args) return { result: "Not scheduled: give the time as YYYY-MM-DD HH:MM." };
        const when = localToIso(args.when, timezone);
        if (Date.parse(when) <= now().getTime()) return { result: "Not scheduled: that time has passed." };
        createCall(db, { residentId, channel: "phone", trigger: "callback", status: "scheduled", scheduledFor: when });
        return { result: "Callback scheduled." };
      }
      case "escalate_urgent": {
        const args = parseJson(rawArguments, z.object({ reason: z.string().min(3).max(300) }));
        if (!args) return { result: "Not sent: say briefly what is urgent." };
        await escalateUrgent?.(args.reason);
        return { result: "The coordinator has been alerted. Tell the resident someone from the club will be in touch soon." };
      }
      default:
        return endOnlyToolbox.execute(name, rawArguments);
    }
  }

  return { definitions, execute };
}
