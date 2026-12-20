import { existsSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import type { Clock } from "./clock.js";
import type { Config } from "./config.js";
import type { Database } from "./db/database.js";
import { loadSampleData, readSampleFile } from "./db/seed.js";
import { hasAdminToken } from "./routes/admin.js";
import { Dialer } from "./calls/dialer.js";
import { createGateway, type LlmGateway } from "./llm/gateway.js";
import { registerCallRoutes } from "./routes/calls.js";
import { registerDashboardRoutes } from "./routes/dashboard.js";
import { registerLiveRoutes } from "./routes/live.js";
import { registerNeedRoutes } from "./routes/needs.js";
import { registerOverviewRoutes } from "./routes/overview.js";
import { registerResidentRoutes } from "./routes/residents.js";
import { registerScheduleRoutes } from "./routes/schedule.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerWriteGuard } from "./routes/write-guard.js";
import { registerVolunteerRoutes } from "./routes/volunteers.js";
import { Scheduler } from "./scheduler/scheduler.js";
import { createSmsSender, type SmsSender } from "./sms/sender.js";
import type { createOutboundCall } from "./twilio/calls.js";
import { LatencyRecorder } from "./voice/latency.js";
import { LiveRegistry } from "./voice/live-registry.js";
import { registerRelayRoute } from "./voice/relay-route.js";
import { registerSimulatorRoutes } from "./voice/simulator-route.js";
import { OpenMeteoForecast, SampleForecast, type ForecastSource } from "./weather/forecast.js";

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
  /** The server's clock; see DEMO_CLOCK. */
  now?: Clock;
  /** Where the forecast comes from. Defaults to WEATHER_SOURCE. */
  weather?: ForecastSource;
  /** Runs the background scheduler. Off in tests, which drive the tick themselves. */
  runScheduler?: boolean;
}

export async function buildApp({
  config,
  webRoot,
  startedAt = new Date(),
  gateway,
  placeCall,
  db,
  samplePath,
  sms,
  now = () => new Date(),
  weather,
  runScheduler = false,
}: AppOptions): Promise<FastifyInstance> {
  // In production the app sits behind Render's proxy, which puts the caller's address in X-Forwarded-For.
  const app = Fastify({ logger: { level: config.NODE_ENV === "test" ? "silent" : config.LOG_LEVEL }, trustProxy: config.NODE_ENV === "production" ? (_address: string, hop: number) => hop < 1 : false });
  const latency = new LatencyRecorder();
  const live = new LiveRegistry();
  const llm = gateway ?? createGateway(config, app.log);
  const texts = sms ?? createSmsSender(config);
  const dialer = new Dialer(config, db, placeCall);
  const club = db.prepare("SELECT timezone, weather_lat, weather_lng FROM clubs LIMIT 1").get() as
    | { timezone: string; weather_lat: number; weather_lng: number }
    | undefined;
  const timeZone = club?.timezone ?? "America/Toronto";
  const forecastSource =
    weather ??
    (config.WEATHER_SOURCE === "open-meteo" && club
      ? new OpenMeteoForecast({ lat: club.weather_lat, lng: club.weather_lng, timeZone }, { now })
      : new SampleForecast(timeZone, now));
  const scheduler = new Scheduler({ db, sms: texts, dialer, weather: forecastSource, logger: app.log, now, autoDial: config.AUTO_DIAL });
  if (runScheduler) {
    scheduler.start();
    app.addHook("onClose", async () => scheduler.stop());
  }

  await app.register(fastifyWebsocket);
  registerWriteGuard(app, { config });

  app.get("/api/health", async () => ({
    status: "ok",
    service: "porchlight",
    llmProfile: config.LLM_PROFILE,
    uptimeSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000),
  }));

  app.post("/api/demo/reset", async (request, reply) => {
    if (!hasAdminToken(config, request)) return reply.code(401).send({ error: "Admin token required" });
    if (!samplePath) return reply.code(503).send({ error: "Sample data is not available" });
    const result = loadSampleData(db, readSampleFile(samplePath), { now: now() });
    await scheduler.tick();
    return result;
  });

  await registerRelayRoute(app, { config, db, gateway: llm, latency, sms: texts, now, live });
  const phoneReady = Boolean(
    config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_PHONE_NUMBER && config.DEMO_DIAL_TO && config.PUBLIC_BASE_URL,
  );
  await registerDashboardRoutes(app, { db, phoneReady });
  await registerOverviewRoutes(app, { db, now, isRunning: (id) => live.get(id) !== undefined });
  await registerNeedRoutes(app, { db, now, sms: texts });
  await registerResidentRoutes(app, { db, now });
  await registerLiveRoutes(app, { db, now, live });
  await registerVolunteerRoutes(app, { db, now });
  await registerScheduleRoutes(app, { db, now });
  await registerSettingsRoutes(app, { db, config, now });
  await registerSimulatorRoutes(app, { config, db, gateway: llm, latency, now });
  await registerCallRoutes(app, { config, db, latency, dialer, sms: texts, now });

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
