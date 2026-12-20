import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import type { Config } from "../config.js";
import type { LlmGateway } from "../llm/gateway.js";
import { candidateUrls, isValidTwilioSignature } from "../twilio/signature.js";
import type { LatencyRecorder } from "./latency.js";
import { welcomeGreeting } from "./prompt.js";
import { CallSession, type SessionTransport } from "./session.js";

export const CLUB_NAME = "Elm Street Student Club";

interface RelayContext {
  config: Config;
  gateway: LlmGateway;
  latency: LatencyRecorder;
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

export async function registerRelayRoute(app: FastifyInstance, { config, gateway, latency }: RelayContext): Promise<void> {
  app.get("/relay", { websocket: true, preValidation: twilioHandshakeGuard(config) }, (socket, request) => {
    const log = request.log.child({ route: "relay" });
    let session: CallSession | undefined;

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
          const preferredName = setup.customParameters?.preferredName ?? "there";
          const persona = { clubName: CLUB_NAME, residentPreferredName: preferredName };
          session = new CallSession({
            gateway,
            transport: relayTransport(socket),
            persona,
            greeting: welcomeGreeting(persona),
            channel: "phone",
            latency,
            logger: log.child({ callSid: setup.callSid }),
          });
          log.info({ callSid: setup.callSid }, "relay session started");
          break;
        }
        case "prompt": {
          const prompt = message as Extract<RelayMessage, { type: "prompt" }>;
          if (prompt.last === false || !prompt.voicePrompt) break;
          void session?.handlePrompt(prompt.voicePrompt);
          break;
        }
        case "interrupt": {
          const interrupt = message as Extract<RelayMessage, { type: "interrupt" }>;
          void session?.handleInterrupt(interrupt.utteranceUntilInterrupt ?? "");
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
      void session?.close();
      log.info("relay session closed");
    });
  });
}
