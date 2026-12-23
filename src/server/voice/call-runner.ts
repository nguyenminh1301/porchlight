import { getResidentContext } from "../care/context.js";
import { markCallFinished, markCallStarted, transcriptFromHistory, type CallChannel } from "../calls/repository.js";
import type { Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { localParts } from "../db/time.js";
import type { LlmGateway } from "../llm/gateway.js";
import { offerNeed, previewMatch } from "../matching/offers.js";
import { runPostCall } from "../postcall/pipeline.js";
import { escalate } from "../safety/escalation.js";
import { EmergencyGuard } from "../safety/guard.js";
import type { SmsSender } from "../sms/sender.js";
import type { LatencyRecorder } from "./latency.js";
import type { LiveRegistry } from "./live-registry.js";
import { welcomeGreeting } from "./prompt.js";
import { CallSession, type EmergencySource, type SessionLogger, type SessionTransport } from "./session.js";
import { callToolbox, describeNow } from "./toolbox.js";

const DAY_NAMES: Record<string, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const ORDER = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** "Tuesday at 7 PM": the next regular call after today. */
export function describeNextCall(callDays: string[], callTime: string, now: Date, timeZone: string): string | undefined {
  if (!callDays.length) return undefined;
  const today = ORDER.indexOf(localParts(now, timeZone).weekday);
  for (let step = 1; step <= 7; step += 1) {
    const day = ORDER[(today + step) % 7]!;
    if (callDays.includes(day)) {
      const [hour, minute] = callTime.split(":").map(Number) as [number, number];
      const clock = `${((hour + 11) % 12) + 1}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
      return `${step === 7 ? "next " : ""}${DAY_NAMES[day]} at ${clock}`;
    }
  }
  return undefined;
}

export interface CallRunnerDeps {
  db: Database;
  gateway: LlmGateway;
  latency: LatencyRecorder;
  logger: SessionLogger;
  sms: SmsSender;
  now?: () => Date;
  /** Follows phone calls for the Live call screen. */
  live?: LiveRegistry;
}

export type ToolEvent =
  | { kind: "tool"; tool: string; arguments: Record<string, unknown>; result: string }
  | { kind: "emergency"; phrase: string; source: EmergencySource }
  | { kind: "match"; needId: string; volunteer: string | null; photoKey: string | null; partner: string | null; reasons: string[] };

export interface RunningCall {
  session: CallSession;
  greeting: string;
  /** What the agent knew at the start of the call. */
  context: ReturnType<typeof getResidentContext>;
  /** Saves the call and starts the summary in the background. */
  finish(status?: "completed" | "failed"): Promise<void>;
  /** Hands the resident's words to the session, noting them for the Live call screen. */
  hear(text: string): Promise<void>;
}

/** Builds a session for a known resident and call, used by phone calls and the simulator alike. */
export function startCall(
  deps: CallRunnerDeps,
  input: {
    callId: string;
    residentId: string;
    channel: CallChannel;
    transport: SessionTransport;
    providerSid?: string;
    /** Told about every tool the agent used, for the simulator's "behind the scenes" panel. */
    onEvent?: (event: ToolEvent) => void;
    /** Text appears at once in the simulator, so it needs no time for a spoken goodbye. */
    goodbyeDelayMs?: number;
  },
): RunningCall {
  const { db, gateway, latency, logger, sms, now = () => new Date() } = deps;
  const live = input.channel === "phone" ? deps.live : undefined;
  const settings = readSettings(db);
  const context = getResidentContext(db, input.residentId, settings);
  const persona = { clubName: context.clubName, residentPreferredName: context.preferredName };
  const greeting = welcomeGreeting(persona);
  const startedAt = now();
  markCallStarted(db, input.callId, input.providerSid ?? null, startedAt);
  if (live) {
    live.start(input.callId);
    live.agentText(input.callId, greeting, true, startedAt);
  }
  const transport: SessionTransport = live
    ? {
        ...input.transport,
        sendText: (token, last, options) => {
          live.agentText(input.callId, token, last, now());
          input.transport.sendText(token, last, options);
        },
        end: (reason) => input.transport.end(reason),
      }
    : input.transport;

  const tools = callToolbox({
    db,
    callId: input.callId,
    residentId: input.residentId,
    timezone: context.timezone,
    now,
    escalateUrgent: async (reason) => {
      await escalate({ db, sms, logger, now }, { residentId: input.residentId, callId: input.callId, kind: "urgent", message: reason });
    },
  });
  /** A need logged on a phone call is offered to a volunteer at once; the simulator only previews the pick. */
  const afterNeed = (needId: string) => {
    if (input.channel === "simulator") {
      const pick = previewMatch(db, needId, now());
      input.onEvent?.({ kind: "match", needId, volunteer: pick.name, photoKey: pick.photoKey, partner: pick.partner, reasons: pick.reasons });
      return;
    }
    void offerNeed({ db, sms, logger, now }, needId).catch((error: unknown) => logger.error({ needId, error: String(error) }, "offer failed"));
  };
  const toolbox = {
    definitions: tools.definitions,
    async execute(name: string, rawArguments: string) {
      const outcome = await tools.execute(name, rawArguments);
      if (input.onEvent) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(rawArguments || "{}") as Record<string, unknown>;
        } catch {
          args = {};
        }
        input.onEvent({ kind: "tool", tool: name, arguments: args, result: outcome.result });
      }
      if (outcome.checkin && input.onEvent) {
        input.onEvent({ kind: "tool", tool: "log_checkin", arguments: { ...outcome.checkin }, result: `Saved ${outcome.checkin.slot}.` });
      }
      if (outcome.needId) {
        live?.event(input.callId, `Need logged: ${String(JSON.parse(rawArguments || "{}").description ?? "a request")}`, "list-checks", "pine", now());
        afterNeed(outcome.needId);
      }
      if (name === "escalate_urgent" && live) {
        live.event(input.callId, "Coordinator alerted", "alert", "red", now());
      }
      return outcome;
    },
  };

  const session = new CallSession({
    gateway,
    transport,
    brief: {
      persona,
      context,
      now: describeNow(startedAt, context.timezone),
      nextCall: describeNextCall(context.callDays, context.callTime, startedAt, context.timezone),
    },
    greeting,
    toolbox,
    safety: {
      guard: new EmergencyGuard(settings.emergencyPhrases, settings.emergencyExceptions),
      onEmergency: async (phrase, utterance, source) => {
        input.onEvent?.({ kind: "emergency", phrase, source });
        const heard = source === "words" ? `Emergency words heard: \u201c${phrase}\u201d` : `Porchlight heard an emergency: ${phrase}`;
        live?.event(input.callId, `${heard}. Porchlight told them to call 911`, "alert", "red", now());
        const said = utterance.slice(0, 120);
        await escalate(
          { db, sms, logger, now },
          {
            residentId: input.residentId,
            callId: input.callId,
            kind: "emergency",
            message:
              source === "words"
                ? `Said "${phrase}" on the call and was told to call 911.`
                : `Described ${phrase} on the call ("${said}") and was told to call 911.`,
          },
        );
      },
    },
    chatCapTurns: settings.chatCapTurns,
    goodbyeDelayMs: input.goodbyeDelayMs === undefined ? undefined : () => input.goodbyeDelayMs!,
    channel: input.channel,
    latency,
    logger,
  });

  let finished = false;
  return {
    session,
    greeting,
    context,
    async hear(text: string) {
      live?.residentText(input.callId, text, now());
      await session.handlePrompt(text);
    },
    async finish(status = "completed") {
      if (finished) return;
      finished = true;
      await session.close();
      live?.end(input.callId);
      markCallFinished(db, input.callId, { status, endReason: session.reason, transcript: transcriptFromHistory(session.history, startedAt) }, now());
      void runPostCall(db, gateway, input.callId).catch((error: unknown) => logger.error({ callId: input.callId, error: String(error) }, "post-call summary failed"));
    },
  };
}
