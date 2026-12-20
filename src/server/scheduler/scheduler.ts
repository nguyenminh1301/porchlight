import type { Dialer } from "../calls/dialer.js";
import type { CallTrigger } from "../calls/repository.js";
import { refreshCareLevels } from "../care/levels.js";
import type { Database } from "../db/database.js";
import { readSettings } from "../db/settings.js";
import { expireStaleOffers } from "../matching/offers.js";
import type { SmsSender } from "../sms/sender.js";
import type { ForecastSource } from "../weather/forecast.js";
import { latestForecast, saveForecast } from "../weather/state.js";
import { planColdSnapCalls, planRegularCalls } from "./planner.js";

export interface SchedulerLogger {
  info(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
}

export interface SchedulerDeps {
  db: Database;
  sms: SmsSender;
  dialer: Dialer;
  weather: ForecastSource;
  logger: SchedulerLogger;
  now: () => Date;
  /** Dial calls that fall due. Off unless AUTO_DIAL is set. */
  autoDial: boolean;
}

/** Calls are dialled only within this long of their time; older ones are left for the coordinator. */
const DIAL_GRACE_MS = 15 * 60 * 1000;

/** One pass of the background work: weather, care levels, offers, call booking and (optionally) dialling. */
export async function runSchedulerTick(deps: SchedulerDeps): Promise<{ coldSnapCalls: string[]; regularCalls: number; expiredOffers: number; dialled: number }> {
  const { db, logger, now } = deps;
  const forecast = await deps.weather.current();
  if (forecast) saveForecast(db, forecast);
  const known = forecast ?? latestForecast(db);
  const settings = readSettings(db);

  const changed = refreshCareLevels(db, settings, now(), known);
  for (const change of changed) logger.info(change, "care level changed");

  const expiredOffers = await expireStaleOffers({ db, sms: deps.sms, logger, now });
  const regularCalls = planRegularCalls(db, now());
  const coldSnapCalls = planColdSnapCalls(db, readSettings(db), known, now());
  if (coldSnapCalls.length) logger.info({ residents: coldSnapCalls }, "booked extra calls for the cold snap");

  let dialled = 0;
  if (deps.autoDial && deps.dialer.configured) {
    const due = db
      .prepare(
        `SELECT id, resident_id, trigger FROM calls
         WHERE channel = 'phone' AND status = 'scheduled' AND scheduled_for <= ? AND scheduled_for > ? ORDER BY scheduled_for LIMIT 3`,
      )
      .all(now().toISOString(), new Date(now().getTime() - DIAL_GRACE_MS).toISOString()) as Array<{ id: string; resident_id: string; trigger: CallTrigger }>;
    for (const call of due) {
      const result = await deps.dialer.dial(call.resident_id, call.trigger, call.id);
      if (result.ok) dialled += 1;
      else logger.error({ callId: call.id, error: result.error }, "scheduled call not placed");
      if (!result.ok && result.status === 429) break;
    }
  }
  return { coldSnapCalls, regularCalls, expiredOffers, dialled };
}

/** Runs the tick every minute until stopped. A slow tick never overlaps the next one. */
export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly deps: SchedulerDeps, private readonly everyMs = 60_000) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await runSchedulerTick(this.deps);
    } catch (error) {
      this.deps.logger.error({ error: String(error) }, "scheduler tick failed");
    } finally {
      this.running = false;
    }
  }
}
