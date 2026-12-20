import type { Config } from "./config.js";
import { demoDayZero, zonedToUtc } from "./db/time.js";

export type Clock = () => Date;

/**
 * The server's notion of now. With DEMO_CLOCK=day0 it starts at 7:14 PM on the sample story's
 * Thursday (Maggie's call in progress) and then runs in real time, so recordings always match.
 */
export function createClock(config: Pick<Config, "DEMO_CLOCK">, timeZone: string, real: () => number = Date.now): Clock {
  if (config.DEMO_CLOCK === "off") return () => new Date(real());
  const startedAt = real();
  const day0 = demoDayZero(new Date(startedAt), timeZone);
  const start = zonedToUtc(day0.year, day0.month, day0.day, "19:14", timeZone).getTime();
  return () => new Date(start + (real() - startedAt));
}
