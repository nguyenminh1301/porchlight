import { describe, expect, it } from "vitest";
import { createClock } from "./clock.js";
import { localParts } from "./db/time.js";

describe("createClock", () => {
  it("uses the real time when the demo clock is off", () => {
    expect(createClock({ DEMO_CLOCK: "off" }, "America/Toronto", () => 1000)().getTime()).toBe(1000);
  });

  it("starts at 7:14 PM on the sample Thursday and keeps running", () => {
    let real = Date.parse("2026-12-20T13:00:00Z"); // a Sunday
    const clock = createClock({ DEMO_CLOCK: "day0" }, "America/Toronto", () => real);
    expect(localParts(clock(), "America/Toronto")).toMatchObject({ weekday: "thu", day: 17, hour: 19, minute: 14 });
    real += 5 * 60_000;
    expect(localParts(clock(), "America/Toronto")).toMatchObject({ hour: 19, minute: 19 });
  });
});
