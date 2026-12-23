import { timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Config } from "../config.js";

/** True when no admin token is configured, or the request carries it as a bearer token. */
export function hasAdminToken(config: Config, request: FastifyRequest): boolean {
  if (!config.ADMIN_TOKEN) return true;
  const expected = Buffer.from(`Bearer ${config.ADMIN_TOKEN}`);
  const given = Buffer.from(request.headers.authorization ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
