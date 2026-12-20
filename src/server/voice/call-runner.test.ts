import { describe, expect, it } from "vitest";
import { describeNextCall } from "./call-runner.js";

describe("describeNextCall", () => {
  const thursdayEvening = new Date("2026-12-18T00:20:00Z");
  it("names the next regular call day", () => {
    expect(describeNextCall(["tue", "thu"], "19:00", thursdayEvening, "America/Toronto")).toBe("Tuesday at 7 PM");
    expect(describeNextCall(["thu"], "19:30", thursdayEvening, "America/Toronto")).toBe("next Thursday at 7:30 PM");
  });
});
