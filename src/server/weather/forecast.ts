import { addDays, localDate, zonedToUtc } from "../db/time.js";

export interface Forecast {
  /** Temperature now, in °C. */
  nowC: number;
  /** Lowest temperature in the next 48 hours, in °C. */
  minNext48hC: number;
  /** Local date (YYYY-MM-DD) of the night with that lowest temperature. */
  coldestNight: string;
  summary: string;
  source: "open-meteo" | "sample";
}

export interface ForecastSource {
  current(): Promise<Forecast | null>;
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (date: { year: number; month: number; day: number }) => `${date.year}-${pad(date.month)}-${pad(date.day)}`;

/**
 * The cold snap from the sample story (SAMPLE_DATA section 9): -9 °C today, -11 °C tomorrow night.
 * Keeps the demo repeatable whatever the real weather is.
 */
export class SampleForecast implements ForecastSource {
  constructor(private readonly timeZone: string, private readonly now: () => Date = () => new Date()) {}

  async current(): Promise<Forecast> {
    return {
      nowC: -6,
      minNext48hC: -11,
      coldestNight: isoDate(localDate(this.now(), this.timeZone, 1)),
      summary: "light snow",
      source: "sample",
    };
  }
}

const WEATHER_WORDS: Array<[number, string]> = [
  [0, "clear"],
  [3, "cloudy"],
  [48, "fog"],
  [57, "drizzle"],
  [67, "rain"],
  [77, "snow"],
  [82, "rain showers"],
  [86, "snow showers"],
  [99, "thunderstorms"],
];

function describeCode(code: number): string {
  return WEATHER_WORDS.find(([upTo]) => code <= upTo)?.[1] ?? "unsettled";
}

/** Real forecast from Open-Meteo (no key needed), cached so the dashboard never hammers it. */
export class OpenMeteoForecast implements ForecastSource {
  private cached: { at: number; forecast: Forecast } | null = null;

  constructor(
    private readonly place: { lat: number; lng: number; timeZone: string },
    private readonly options: { fetchImpl?: typeof fetch; now?: () => Date; cacheMs?: number } = {},
  ) {}

  async current(): Promise<Forecast | null> {
    const { fetchImpl = fetch, now = () => new Date(), cacheMs = 30 * 60 * 1000 } = this.options;
    if (this.cached && now().getTime() - this.cached.at < cacheMs) return this.cached.forecast;
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.searchParams.set("latitude", String(this.place.lat));
    url.searchParams.set("longitude", String(this.place.lng));
    url.searchParams.set("current", "temperature_2m,weather_code");
    url.searchParams.set("hourly", "temperature_2m");
    url.searchParams.set("forecast_days", "3");
    url.searchParams.set("timezone", "UTC");
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) return this.cached?.forecast ?? null;
      const body = (await response.json()) as {
        current?: { temperature_2m?: number; weather_code?: number };
        hourly?: { time?: string[]; temperature_2m?: Array<number | null> };
      };
      const times = body.hourly?.time ?? [];
      const temps = body.hourly?.temperature_2m ?? [];
      const start = now().getTime();
      let min = Number.POSITIVE_INFINITY;
      let minAt = now();
      times.forEach((time, index) => {
        const at = Date.parse(`${time}:00Z`);
        const temp = temps[index];
        if (typeof temp !== "number" || at < start || at > start + 48 * 3600 * 1000) return;
        if (temp < min) {
          min = temp;
          minAt = new Date(at);
        }
      });
      if (!Number.isFinite(min) || typeof body.current?.temperature_2m !== "number") return this.cached?.forecast ?? null;
      // A low before 6 AM belongs to the night that started the evening before.
      const local = localDate(minAt, this.place.timeZone);
      const sixAm = zonedToUtc(local.year, local.month, local.day, "06:00", this.place.timeZone);
      const night = minAt < sixAm ? addDays(local, -1) : local;
      const forecast: Forecast = {
        nowC: Math.round(body.current.temperature_2m),
        minNext48hC: Math.round(min),
        coldestNight: isoDate(night),
        summary: describeCode(body.current.weather_code ?? -1),
        source: "open-meteo",
      };
      this.cached = { at: now().getTime(), forecast };
      return forecast;
    } catch {
      return this.cached?.forecast ?? null;
    }
  }
}
