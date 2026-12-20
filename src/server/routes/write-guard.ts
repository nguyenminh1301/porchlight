import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import { hasAdminToken } from "./admin.js";

/** Writes that stay open without the password: the call simulator is for anyone trying the demo. */
const OPEN_WRITES = ["/api/simulator/"];
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;

/**
 * When ADMIN_TOKEN is set, every dashboard change needs it as a bearer token; reading stays open.
 * After too many wrong tries from one address, that address waits out the window.
 */
export function registerWriteGuard(app: FastifyInstance, { config, now = () => Date.now() }: { config: Config; now?: () => number }): void {
  if (!config.ADMIN_TOKEN) return;
  const failures = new Map<string, { count: number; since: number }>();

  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0] ?? "";
    if (!WRITE_METHODS.has(request.method) || !path.startsWith("/api/") || OPEN_WRITES.some((prefix) => path.startsWith(prefix))) return;
    const record = failures.get(request.ip);
    if (record && now() - record.since > WINDOW_MS) failures.delete(request.ip);
    const current = failures.get(request.ip);
    if (current && current.count >= MAX_FAILURES) return reply.code(429).send({ error: "Too many wrong passwords. Try again in 15 minutes." });
    if (hasAdminToken(config, request)) {
      failures.delete(request.ip);
      return;
    }
    if (request.headers.authorization) failures.set(request.ip, { count: (current?.count ?? 0) + 1, since: current?.since ?? now() });
    return reply.code(401).send({ error: "Password required" });
  });

  /** Lets the dashboard check a password before it retries a change. The guard above does the check. */
  app.post("/api/auth/check", async (_request, reply) => reply.code(204).send());
}
