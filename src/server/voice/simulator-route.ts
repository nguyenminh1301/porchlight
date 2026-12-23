import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { z } from "zod";
import { residentExists } from "../care/context.js";
import { createCall, markCallFinished } from "../calls/repository.js";
import { planRetry } from "../calls/retry.js";
import type { Config } from "../config.js";
import type { Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import type { LlmGateway } from "../llm/gateway.js";
import { escalate } from "../safety/escalation.js";
import { LogOnlySmsSender } from "../sms/sender.js";
import { startCall, type RunningCall } from "./call-runner.js";
import type { LatencyRecorder } from "./latency.js";
import type { SessionTransport } from "./session.js";

interface SimulatorContext {
  config: Config;
  db: Database;
  gateway: LlmGateway;
  latency: LatencyRecorder;
  now?: () => Date;
}

/** Messages the browser sends. */
const clientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("say"), text: z.string().trim().min(1).max(300) }),
  z.object({ type: z.literal("hangup") }),
]);

export const SIMULATOR_LIMITS = { messagesPerCall: 40, idleMs: 5 * 60 * 1000 };

/**
 * The browser call simulator. It runs the same session engine and tools as a phone call, but
 * nothing leaves the server: texts go to a log-only sender, so no phone rings and nobody is texted.
 */
export async function registerSimulatorRoutes(app: FastifyInstance, { config, db, gateway, latency, now = () => new Date() }: SimulatorContext) {
  const practiceTexts = new LogOnlySmsSender();
  const started: number[] = [];

  const underHourlyCap = (): boolean => {
    const hourAgo = Date.now() - 60 * 60 * 1000;
    while (started.length && started[0]! < hourAgo) started.shift();
    if (started.length >= config.SIMULATOR_CALLS_PER_HOUR) return false;
    started.push(Date.now());
    return true;
  };

  app.get("/ws/simulator", { websocket: true }, (socket: WebSocket, request) => {
    const log = request.log.child({ route: "simulator" });
    const send = (message: Record<string, unknown>) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };
    const residentId = (request.query as { residentId?: string }).residentId ?? "";
    if (!residentExists(db, residentId)) {
      send({ type: "error", message: "Unknown resident" });
      socket.close(1008, "Unknown resident");
      return;
    }
    if (!underHourlyCap()) {
      send({ type: "error", message: "The simulator is busy. Please try again in a few minutes." });
      socket.close(1013, "Busy");
      return;
    }

    const callId = createCall(db, { residentId, channel: "simulator", trigger: "manual", status: "in_progress" });
    const transport: SessionTransport = {
      sendText: (token, last, options) => send({ type: "token", text: token, last, urgent: options?.interruptible === false }),
      end: (reason) => {
        send({ type: "ended", reason });
        void call.finish().then(() => socket.close(1000, "Call ended"));
      },
    };
    const call: RunningCall = startCall(
      { db, gateway, latency, sms: practiceTexts, logger: log.child({ callId }), now },
      { callId, residentId, channel: "simulator", transport, goodbyeDelayMs: 1500, onEvent: (event) => send({ type: "event", ...event }) },
    );
    send({
      type: "ready",
      callId,
      greeting: call.greeting,
      knew: {
        coordinatorNotes: call.context.coordinatorFacts.length,
        recentCalls: Math.min(readSettings(db).recallSummaries, countPastCalls(db, residentId)),
        followUp: call.context.recall.followUp !== null,
      },
    });

    let messages = 0;
    let idle = setTimeout(() => void hangUp("idle"), SIMULATOR_LIMITS.idleMs);
    const hangUp = async (reason: string) => {
      clearTimeout(idle);
      send({ type: "ended", reason });
      await call.finish();
      socket.close(1000, "Call ended");
    };

    socket.on("message", (raw) => {
      let parsed: z.infer<typeof clientMessage>;
      try {
        parsed = clientMessage.parse(JSON.parse(raw.toString()));
      } catch {
        send({ type: "error", message: "Messages must be up to 300 characters." });
        return;
      }
      clearTimeout(idle);
      idle = setTimeout(() => void hangUp("idle"), SIMULATOR_LIMITS.idleMs);
      if (parsed.type === "hangup") {
        void hangUp("resident_hung_up");
        return;
      }
      messages += 1;
      if (messages > SIMULATOR_LIMITS.messagesPerCall) {
        void hangUp("message_limit");
        return;
      }
      send({ type: "heard", text: parsed.text });
      void call.session.handlePrompt(parsed.text);
    });

    socket.on("close", () => {
      clearTimeout(idle);
      void call.finish();
    });
  });

  /** The "Don't pick up" moment: an unanswered practice call, retried like a real one. */
  app.post("/api/simulator/no-answer", async (request, reply) => {
    const body = z.object({ residentId: z.string() }).safeParse(request.body ?? {});
    if (!body.success || !residentExists(db, body.data.residentId)) return reply.code(404).send({ error: "Unknown resident" });
    const residentId = body.data.residentId;
    const callId = createCall(db, { residentId, channel: "simulator", trigger: "manual", status: "in_progress" });
    markCallFinished(db, callId, { status: "no_answer", endReason: null, transcript: [] }, now());
    const plan = planRetry(db, residentId, readSettings(db), now());
    if (plan.kind === "exhausted") {
      await escalate(
        { db, sms: practiceTexts, logger: request.log, now },
        { residentId, callId, kind: "missed_calls", message: `${plan.missed} calls in a row went unanswered.` },
      );
      return { callId, retry: null, alerted: true };
    }
    return { callId, retry: plan.at, alerted: false };
  });
}

function countPastCalls(db: Database, residentId: string): number {
  return (db.prepare("SELECT count(*) AS n FROM calls WHERE resident_id = ? AND status = 'completed'").get(residentId) as { n: number }).n;
}
