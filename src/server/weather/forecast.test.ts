import { describe, expect, it } from "vitest";
import { OpenMeteoForecast, SampleForecast } from "./forecast.js";

const NOW = new Date("2026-12-18T00:14:00Z");

describe("SampleForecast", () => {
  it("replays the story's cold snap with tomorrow night the coldest", async () => {
    expect(await new SampleForecast("America/Toronto", () => NOW).current()).toMatchObject({ minNext48hC: -11, coldestNight: "2026-12-18" });
  });
});

describe("OpenMeteoForecast", () => {
  const hours = Array.from({ length: 72 }, (_, index) => new Date(Date.parse("2026-12-18T00:00:00Z") + index * 3600_000).toISOString().slice(0, 16));
  const temps = hours.map((_, index) => (index === 33 ? -14.4 : -3));
  const body = { current: { temperature_2m: -2.6, weather_code: 73 }, hourly: { time: hours, temperature_2m: temps } };

  it("finds the lowest temperature in the next 48 hours and its night", async () => {
    let calls = 0;
    const source = new OpenMeteoForecast(
      { lat: 44.2, lng: -76.5, timeZone: "America/Toronto" },
      {
        now: () => NOW,
        fetchImpl: (async () => {
          calls += 1;
          return new Response(JSON.stringify(body));
        }) as typeof fetch,
      },
    );
    // Hour 33 is 09:00 UTC on Dec 19, 4 AM in Toronto: it belongs to the night of Dec 18.
    expect(await source.current()).toEqual({ nowC: -3, minNext48hC: -14, coldestNight: "2026-12-18", summary: "snow", source: "open-meteo" });
    await source.current();
    expect(calls).toBe(1);
  });

  it("returns null when the service fails and nothing is cached", async () => {
    const source = new OpenMeteoForecast({ lat: 0, lng: 0, timeZone: "UTC" }, { fetchImpl: (async () => new Response("no", { status: 500 })) as typeof fetch });
    expect(await source.current()).toBeNull();
  });
});
