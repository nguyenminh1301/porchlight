import { existsSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Database } from "./db/database.js";
import { loadSampleData, readSampleFile } from "./db/seed.js";
import { hasAdminToken } from "./routes/admin.js";
import { Dialer } from "./calls/dialer.js";
import { createGateway, type LlmGateway } from "./llm/gateway.js";
import { registerCallRoutes } from "./routes/calls.js";
import { registerDashboardRoutes } from "./routes/dashboard.js";
import { createSmsSender, type SmsSender } from "./sms/sender.js";
import type { createOutboundCall } from "./twilio/calls.js";
import { LatencyRecorder } from "./voice/latency.js";
import { registerRelayRoute } from "./voice/relay-route.js";
import { registerSimulatorRoutes } from "./voice/simulator-route.js";

export interface AppOptions {
  config: Config;
  /** Folder with the built dashboard. When it does not exist, only the API is served. */
  webRoot?: string;
  startedAt?: Date;
  gateway?: LlmGateway;
  placeCall?: typeof createOutboundCall;
  db: Database;
  /** Path of seed/sample.json, used by the demo reset endpoint. */
  samplePath?: string;
  sms?: SmsSender;
}

export async function buildApp({ config, webRoot, startedAt = new Date(), gateway, placeCall, db, samplePath, sms }: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: config.NODE_ENV === "test" ? "silent" : config.LOG_LEVEL } });
  const latency = new LatencyRecorder();
  const llm = gateway ?? createGateway(config, app.log);
  const texts = sms ?? createSmsSender(config);
  const dialer = new Dialer(config, db, placeCall);

  await app.register(fastifyWebsocket);

  app.get("/api/health", async () => ({
    status: "ok",
    service: "porchlight",
    llmProfile: config.LLM_PROFILE,
    uptimeSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000),
  }));

  app.post("/api/demo/reset", async (request, reply) => {
    if (!hasAdminToken(config, request)) return reply.code(401).send({ error: "Admin token required" });
    if (!samplePath) return reply.code(503).send({ error: "Sample data is not available" });
    return loadSampleData(db, readSampleFile(samplePath));
  });

  await registerRelayRoute(app, { config, db, gateway: llm, latency, sms: texts });
  await registerDashboardRoutes(app, { db });
  await registerSimulatorRoutes(app, { config, db, gateway: llm, latency });
  await registerCallRoutes(app, { config, db, latency, dialer, sms: texts });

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
