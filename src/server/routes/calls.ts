import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { createCall, setCallProviderSid } from "../calls/repository.js";
import type { Database } from "../db/database.js";
import { createOutboundCall, relayTwiml } from "../twilio/calls.js";
import { candidateUrls, isValidTwilioSignature } from "../twilio/signature.js";
import type { LatencyRecorder } from "../voice/latency.js";
import { welcomeGreeting } from "../voice/prompt.js";
import { hasAdminToken } from "./admin.js";

interface CallsContext {
  config: Config;
  db: Database;
  latency: LatencyRecorder;
  placeCall?: typeof createOutboundCall;
  now?: () => number;
}

const startCallBody = z.object({
  residentId: z.string().trim().min(1).max(40).default("maggie"),
});

export async function registerCallRoutes(app: FastifyInstance, context: CallsContext): Promise<void> {
  const { config, db, latency, placeCall = createOutboundCall, now = Date.now } = context;
  const recentCalls: number[] = [];

  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.post("/api/calls", async (request, reply: FastifyReply) => {
    if (!hasAdminToken(config, request)) return reply.code(401).send({ error: "Admin token required" });
    const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, DEMO_DIAL_TO, PUBLIC_BASE_URL } = config;
    if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_PHONE_NUMBER || !DEMO_DIAL_TO || !PUBLIC_BASE_URL) {
      return reply.code(503).send({ error: "Phone calls are not configured on this server" });
    }
    const hourAgo = now() - 60 * 60 * 1000;
    while (recentCalls.length && recentCalls[0]! < hourAgo) recentCalls.shift();
    if (recentCalls.length >= config.MAX_CALLS_PER_HOUR) {
      return reply.code(429).send({ error: "Hourly call limit reached" });
    }
    const parsed = startCallBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Invalid request" });

    const resident = db
      .prepare("SELECT r.preferred_name, r.area_label, c.name AS club_name FROM residents r JOIN clubs c ON c.id = r.club_id WHERE r.id = ?")
      .get(parsed.data.residentId) as { preferred_name: string; area_label: string; club_name: string } | undefined;
    if (!resident) return reply.code(404).send({ error: "Unknown resident" });

    const callId = createCall(db, { residentId: parsed.data.residentId, channel: "phone", trigger: "manual", status: "dialing" });
    const persona = { clubName: resident.club_name, residentPreferredName: resident.preferred_name };
    const twiml = relayTwiml({
      publicBaseUrl: PUBLIC_BASE_URL,
      welcomeGreeting: welcomeGreeting(persona),
      hints: ["Porchlight", resident.club_name, resident.preferred_name, resident.area_label],
      parameters: { callId, residentId: parsed.data.residentId },
    });
    recentCalls.push(now());
    try {
      const callSid = await placeCall({
        accountSid: TWILIO_ACCOUNT_SID,
        authToken: TWILIO_AUTH_TOKEN,
        from: TWILIO_PHONE_NUMBER,
        to: DEMO_DIAL_TO,
        twiml,
      });
      setCallProviderSid(db, callId, callSid);
      request.log.info({ callId, callSid }, "outbound call placed");
      return reply.code(201).send({ callId, callSid });
    } catch (error) {
      db.prepare("UPDATE calls SET status = 'failed', end_reason = 'dial_failed' WHERE id = ?").run(callId);
      request.log.error({ error: String(error) }, "outbound call failed");
      return reply.code(502).send({ error: "Twilio did not place the call" });
    }
  });

  app.post("/twilio/relay-ended", async (request, reply) => {
    const params = (request.body ?? {}) as Record<string, string>;
    if (config.TWILIO_AUTH_TOKEN && config.PUBLIC_BASE_URL) {
      const signature = request.headers["x-twilio-signature"];
      const valid = isValidTwilioSignature(
        config.TWILIO_AUTH_TOKEN,
        typeof signature === "string" ? signature : undefined,
        candidateUrls(config.PUBLIC_BASE_URL, request.url),
        params,
      );
      if (!valid) return reply.code(403).send({ error: "Invalid signature" });
    }
    request.log.info({ callSid: params.CallSid, status: params.SessionStatus, handoff: params.HandoffData }, "relay session ended");
    if (params.CallSid) {
      // A call that never reached the relay was not answered.
      db.prepare("UPDATE calls SET status = 'no_answer', ended_at = ? WHERE provider_sid = ? AND status = 'dialing'").run(
        new Date().toISOString(),
        params.CallSid,
      );
    }
    return reply.type("text/xml").send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
  });

  app.get("/api/latency", async () => ({ summary: latency.summary(), recent: latency.recent(20) }));
}
