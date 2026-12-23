import { describe, expect, it } from "vitest";
import { defaultSettings } from "../db/settings.js";
import { EmergencyGuard, isGoodbye, normalizeUtterance } from "./guard.js";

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
    "I just fell",
    "I just fall",
    "i fell down",
    "I've had a fall",
    "I had a nasty fall this morning",
    "I took a tumble on the steps",
    "I have just fallen over",
    "I fel in the bathroom",
    "I hit my head",
    "I'm fail. Help me.",
    "I am failed",
    "I'm on the floor",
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
    "I just fall asleep in front of the TV",
    "I had fallen asleep by nine",
    "I'm afraid I might fall on the ice",
    "If I fall, my daughter checks on me",
    "I don't want to fall again",
    "I nearly fell but caught the rail",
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
    expect(normalizeUtterance("It’s COLD!")).toBe(" it is cold ");
  });

  it("reads every way of saying a fall as the same phrase", () => {
    for (const said of ["I’ve FALLEN!", "I just fall", "I've had a fall", "I fel"]) expect(normalizeUtterance(said)).toBe(" i fell ");
    expect(normalizeUtterance("if I fall")).toBe(" if i fall ");
  });
});

describe("isGoodbye", () => {
  it.each(["Bye.", "bye bye", "Okay, bye now", "Goodbye, Walt", "Thanks, bye", "I have to go now", "Talk to you later", "Good night dear"])("hears %s as a goodbye", (said) => {
    expect(isGoodbye(said)).toBe(true);
  });

  it.each(["Bye the way, my knee hurts", "Can you say bye to Karen for me?", "I fell", "Hello?", "No, don't go yet"])("does not hear %s as a goodbye", (said) => {
    expect(isGoodbye(said)).toBe(false);
  });
});
