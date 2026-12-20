import { existsSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import { createGateway, type LlmGateway } from "./llm/gateway.js";
import { registerCallRoutes } from "./routes/calls.js";
import type { createOutboundCall } from "./twilio/calls.js";
import { LatencyRecorder } from "./voice/latency.js";
import { registerRelayRoute } from "./voice/relay-route.js";

export interface AppOptions {
  config: Config;
  /** Folder with the built dashboard. When it does not exist, only the API is served. */
  webRoot?: string;
  startedAt?: Date;
  gateway?: LlmGateway;
  placeCall?: typeof createOutboundCall;
}

export async function buildApp({ config, webRoot, startedAt = new Date(), gateway, placeCall }: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: config.NODE_ENV === "test" ? "silent" : config.LOG_LEVEL } });
  const latency = new LatencyRecorder();
  const llm = gateway ?? createGateway(config, app.log);

  await app.register(fastifyWebsocket);

  app.get("/api/health", async () => ({
    status: "ok",
    service: "porchlight",
    llmProfile: config.LLM_PROFILE,
    uptimeSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000),
  }));

  await registerRelayRoute(app, { config, gateway: llm, latency });
  await registerCallRoutes(app, { config, latency, placeCall });

  if (webRoot && existsSync(webRoot)) {
    await app.register(fastifyStatic, { root: webRoot, wildcard: false });
    // The dashboard routes on the client, so unknown non-API paths get the app shell.
    app.setNotFoundHandler((request, reply) => {
      if (request.method === "GET" && !request.url.startsWith("/api/")) {
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({ error: "Not found" });
    });
  } else {
    app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: "Not found" }));
  }

  return app;
}
