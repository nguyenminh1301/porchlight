import { existsSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import type { Config } from "./config.js";

export interface AppOptions {
  config: Config;
  /** Folder with the built dashboard. When it does not exist, only the API is served. */
  webRoot?: string;
  startedAt?: Date;
}

export async function buildApp({ config, webRoot, startedAt = new Date() }: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: config.NODE_ENV === "test" ? "silent" : config.LOG_LEVEL } });

  app.get("/api/health", async () => ({
    status: "ok",
    service: "porchlight",
    llmProfile: config.LLM_PROFILE,
    uptimeSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000),
  }));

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
