import { describe, expect, it } from "vitest";
import { defaultSettings } from "../db/settings.js";
import { EmergencyGuard, normalizeUtterance } from "./guard.js";

const guard = new EmergencyGuard(defaultSettings.emergencyPhrases, defaultSettings.emergencyExceptions);

describe("EmergencyGuard", () => {
  it.each([
    "I fell in the kitchen and I can't get up.",
    "I've fallen",
    "Oh dear, I have fallen down the stairs",
    "I CAN NOT BREATHE",
    "I cannot breathe properly",
    "I’m hurt",
    "There's a fire in the kitchen",
    "there is a fire",
    "I smell gas.",
    "please call an ambulance",
    "I've got chest pain",
  ])("trips on %s", (utterance) => {
    expect(guard.check(utterance)).not.toBeNull();
  });

  it.each([
    "Could you help me with groceries?",
    "I fell asleep in my chair",
    "I fell in love with that song",
    "I fell behind on my letters",
    "My neighbor fell last week but she's fine",
    "I didn't fall, don't worry",
    "Help!",
    "The fireplace is lovely",
    "I'm hurting for some company",
    "chest of drawers needs moving",
  ])("ignores %s", (utterance) => {
    expect(guard.check(utterance)).toBeNull();
  });

  it("names the phrase that matched", () => {
    expect(guard.check("I smell gas in the hallway")).toEqual({ phrase: "I smell gas" });
  });

  it("never matches a single word, even if one is configured", () => {
    expect(new EmergencyGuard(["help"]).check("help")).toBeNull();
  });

  it("normalizes apostrophes and contractions", () => {
    expect(normalizeUtterance("I’ve FALLEN!")).toBe(" i have fallen ");
  });
});
