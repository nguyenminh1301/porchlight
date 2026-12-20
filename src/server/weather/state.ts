import type { Database } from "../db/database.js";
import type { Settings } from "../db/settings.js";
import type { Forecast } from "./forecast.js";

const KEY = "weather.latest";

/** Keeps the latest forecast in the database so calls and the dashboard can read it without waiting. */
export function saveForecast(db: Database, forecast: Forecast): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY, JSON.stringify(forecast));
}

export function latestForecast(db: Database): Forecast | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as Forecast;
  } catch {
    return null;
  }
}

/** True when the forecast low for the next 48 hours is below the club's cold limit. */
export function isColdSnap(forecast: Forecast | null, settings: Settings): boolean {
  return forecast !== null && forecast.minNext48hC < settings.weather.coldLimitC;
}
