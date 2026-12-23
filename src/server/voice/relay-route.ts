import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import { getCall } from "../calls/repository.js";
import type { Config } from "../config.js";
import type { Database } from "../db/database.js";
import type { LlmGateway } from "../llm/gateway.js";
import type { SmsSender } from "../sms/sender.js";
import { candidateUrls, isValidTwilioSignature } from "../twilio/signature.js";
import { startCall, type RunningCall } from "./call-runner.js";
import type { LatencyRecorder } from "./latency.js";
import type { LiveRegistry } from "./live-registry.js";
import type { SessionTransport } from "./session.js";

interface RelayContext {
  config: Config;
  db: Database;
  gateway: LlmGateway;
  latency: LatencyRecorder;
  sms: SmsSender;
  now?: () => Date;
  live?: LiveRegistry;
}

type RelayMessage =
  | { type: "setup"; callSid?: string; customParameters?: Record<string, string> }
  | { type: "prompt"; voicePrompt?: string; last?: boolean }
  | { type: "interrupt"; utteranceUntilInterrupt?: string }
  | { type: "error"; description?: string }
  | { type: string };

/** Rejects WebSocket handshakes that Twilio did not sign. */
export function twilioHandshakeGuard(config: Config) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!config.TWILIO_AUTH_TOKEN || !config.PUBLIC_BASE_URL) {
      if (config.NODE_ENV === "production") return reply.code(403).send({ error: "Relay is not configured" });
      return;
    }
    const signature = request.headers["x-twilio-signature"];
    const valid = isValidTwilioSignature(
      config.TWILIO_AUTH_TOKEN,
      typeof signature === "string" ? signature : undefined,
      candidateUrls(config.PUBLIC_BASE_URL, request.url),
    );
    if (!valid) {
      request.log.warn({ url: request.url }, "rejected relay handshake with a bad signature");
      return reply.code(403).send({ error: "Invalid signature" });
    }
  };
}

function relayTransport(socket: WebSocket): SessionTransport {
  const send = (message: Record<string, unknown>) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  };
  return {
    sendText: (token, last, options = {}) => send({ type: "text", token, last, ...options }),
    end: (reason) => send({ type: "end", handoffData: JSON.stringify({ reason }) }),
  };
}

export async function registerRelayRoute(app: FastifyInstance, { config, db, gateway, latency, sms, live, now = () => new Date() }: RelayContext): Promise<void> {
  app.get("/relay", { websocket: true, preValidation: twilioHandshakeGuard(config) }, (socket, request) => {
    const log = request.log.child({ route: "relay" });
    let call: RunningCall | undefined;

    socket.on("message", (raw) => {
      let message: RelayMessage;
      try {
        message = JSON.parse(raw.toString()) as RelayMessage;
      } catch {
        log.warn("ignored a relay message that is not JSON");
        return;
      }
      switch (message.type) {
        case "setup": {
          const setup = message as Extract<RelayMessage, { type: "setup" }>;
          const callId = setup.customParameters?.callId ?? "";
          const record = getCall(db, callId);
          if (!record || !["dialing", "in_progress"].includes(record.status)) {
            log.warn({ callId, callSid: setup.callSid }, "relay setup for an unknown call");
            socket.close(1008, "Unknown call");
            return;
          }
          call = startCall(
            { db, gateway, latency, sms, now, live, logger: log.child({ callId, callSid: setup.callSid }) },
            { callId, residentId: record.resident_id, channel: "phone", transport: relayTransport(socket), providerSid: setup.callSid },
          );
          log.info({ callId, callSid: setup.callSid }, "relay session started");
          break;
        }
        case "prompt": {
          const prompt = message as Extract<RelayMessage, { type: "prompt" }>;
          if (prompt.last === false || !prompt.voicePrompt) break;
          void call?.hear(prompt.voicePrompt);
          break;
        }
        case "interrupt": {
          const interrupt = message as Extract<RelayMessage, { type: "interrupt" }>;
          void call?.session.handleInterrupt(interrupt.utteranceUntilInterrupt ?? "");
          break;
        }
        case "error":
          log.warn({ description: (message as { description?: string }).description }, "relay reported an error");
          break;
        default:
          log.debug({ type: message.type }, "ignored relay message");
      }
    });

    socket.on("close", () => {
      void call?.finish();
      log.info("relay session closed");
    });
  });
}
