import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Dialer } from "../calls/dialer.js";
import { planRetry } from "../calls/retry.js";
import type { Config } from "../config.js";
import type { Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { handleVolunteerReply } from "../matching/offers.js";
import { escalate } from "../safety/escalation.js";
import type { SmsSender } from "../sms/sender.js";
import { escapeXml, voicemailTwiml } from "../twilio/calls.js";
import { candidateUrls, isValidTwilioSignature } from "../twilio/signature.js";
import type { LatencyRecorder } from "../voice/latency.js";
import { hasAdminToken } from "./admin.js";

interface CallsContext {
  config: Config;
  db: Database;
  latency: LatencyRecorder;
  dialer: Dialer;
  sms: SmsSender;
  now?: () => Date;
}

const startCallBody = z.object({
  residentId: z.string().trim().min(1).max(40).default("maggie"),
});

const HANGUP = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
const MISSED_STATUSES = new Set(["no-answer", "busy"]);

export async function registerCallRoutes(app: FastifyInstance, context: CallsContext): Promise<void> {
  const { config, db, latency, dialer, sms, now = () => new Date() } = context;

  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  /** Twilio webhooks must carry a valid signature whenever Twilio is configured. */
  const signedByTwilio = (request: FastifyRequest): boolean => {
    if (!config.TWILIO_AUTH_TOKEN || !config.PUBLIC_BASE_URL) return config.NODE_ENV !== "production";
    const signature = request.headers["x-twilio-signature"];
    return isValidTwilioSignature(
      config.TWILIO_AUTH_TOKEN,
      typeof signature === "string" ? signature : undefined,
      candidateUrls(config.PUBLIC_BASE_URL, request.url),
      (request.body ?? {}) as Record<string, string>,
    );
  };

  /** After a missed call: book a retry, or alert the coordinator once the retries are used up. */
  const afterMissedCall = async (residentId: string, callId: string, log: FastifyRequest["log"]) => {
    const plan = planRetry(db, residentId, readSettings(db), now());
    if (plan.kind === "retry") {
      log.info({ callId, retryCallId: plan.callId, at: plan.at }, "retry booked");
      return;
    }
    await escalate(
      { db, sms, logger: log, now },
      { residentId, callId, kind: "missed_calls", message: `${plan.missed} calls in a row went unanswered.` },
    );
  };

  app.post("/api/calls", async (request, reply: FastifyReply) => {
    if (!hasAdminToken(config, request)) return reply.code(401).send({ error: "Admin token required" });
    const parsed = startCallBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid request" });
    const result = await dialer.dial(parsed.data.residentId, "manual");
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    request.log.info({ callId: result.callId, callSid: result.callSid }, "outbound call placed");
    return reply.code(201).send({ callId: result.callId, callSid: result.callSid });
  });

  /** Used when voicemail detection is on: Twilio asks what to do once it knows who answered. */
  app.post("/twilio/answer", async (request, reply) => {
    if (!signedByTwilio(request)) return reply.code(403).send({ error: "Invalid signature" });
    const callId = (request.query as { callId?: string }).callId ?? "";
    const params = (request.body ?? {}) as Record<string, string>;
    const call = db.prepare("SELECT resident_id FROM calls WHERE id = ?").get(callId) as { resident_id: string } | undefined;
    if (!call) return reply.type("text/xml").send(HANGUP);

    if ((params.AnsweredBy ?? "").startsWith("machine") || params.AnsweredBy === "fax") {
      db.prepare("UPDATE calls SET status = 'voicemail', ended_at = ? WHERE id = ?").run(now().toISOString(), callId);
      const club = db.prepare("SELECT name FROM clubs LIMIT 1").get() as { name: string } | undefined;
      await afterMissedCall(call.resident_id, callId, request.log);
      return reply.type("text/xml").send(voicemailTwiml(club?.name ?? "volunteer club"));
    }
    return reply.type("text/xml").send(dialer.relayTwimlFor(callId, call.resident_id) ?? HANGUP);
  });

  /** Final status of every outbound call. Unanswered calls are marked and retried. */
  app.post("/twilio/call-status", async (request, reply) => {
    if (!signedByTwilio(request)) return reply.code(403).send({ error: "Invalid signature" });
    const params = (request.body ?? {}) as Record<string, string>;
    const call = db.prepare("SELECT id, resident_id, status FROM calls WHERE provider_sid = ?").get(params.CallSid ?? "") as
      | { id: string; resident_id: string; status: string }
      | undefined;
    if (!call) return reply.code(204).send();
    request.log.info({ callId: call.id, callStatus: params.CallStatus }, "call status");

    if (MISSED_STATUSES.has(params.CallStatus ?? "") && call.status === "dialing") {
      db.prepare("UPDATE calls SET status = 'no_answer', ended_at = ? WHERE id = ?").run(now().toISOString(), call.id);
      await afterMissedCall(call.resident_id, call.id, request.log);
    } else if (["failed", "canceled"].includes(params.CallStatus ?? "") && call.status === "dialing") {
      db.prepare("UPDATE calls SET status = 'failed', ended_at = ? WHERE id = ?").run(now().toISOString(), call.id);
    } else if (params.CallStatus === "completed" && call.status === "dialing") {
      // Answered but never reached the relay (for example the resident hung up during the greeting).
      db.prepare("UPDATE calls SET status = 'no_answer', ended_at = ? WHERE id = ?").run(now().toISOString(), call.id);
      await afterMissedCall(call.resident_id, call.id, request.log);
    }
    return reply.code(204).send();
  });

  app.post("/twilio/relay-ended", async (request, reply) => {
    if (!signedByTwilio(request)) return reply.code(403).send({ error: "Invalid signature" });
    const params = (request.body ?? {}) as Record<string, string>;
    request.log.info({ callSid: params.CallSid, status: params.SessionStatus, handoff: params.HandoffData }, "relay session ended");
    return reply.type("text/xml").send(HANGUP);
  });

  /** A volunteer's text back: YES, NO or DONE <hours>. The answer goes back as the reply text. */
  app.post("/twilio/sms", async (request, reply) => {
    if (!signedByTwilio(request)) return reply.code(403).send({ error: "Invalid signature" });
    const params = (request.body ?? {}) as Record<string, string>;
    const answer = await handleVolunteerReply(
      { db, sms, logger: request.log, now, demoPhone: config.DEMO_SMS_TO },
      { from: params.From ?? "", body: (params.Body ?? "").slice(0, 320) },
    );
    return reply.type("text/xml").send(`<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(answer)}</Message></Response>`);
  });

  app.get("/api/latency", async () => ({ summary: latency.summary(), recent: latency.recent(20) }));
}
