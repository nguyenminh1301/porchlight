import { describe, expect, it } from "vitest";
import { systemPrompt } from "./prompt.js";

describe("systemPrompt", () => {
  const prompt = systemPrompt({ persona: { clubName: "Elm Street Student Club", residentPreferredName: "Walt" } });

  it("moves on after a hello instead of asking again whether now is a good time", () => {
    expect(prompt).toMatch(/hello, yes or anything friendly, take it as a yes/);
  });

  it("closes on a goodbye and books a callback only for a time the neighbor named", () => {
    expect(prompt).toMatch(/If they say goodbye or want to stop, say a short warm goodbye/);
    expect(prompt).toMatch(/Only when they name a day and time, call schedule_callback/);
  });

  it("hands emergencies to the fixed script and never offers to place a call", () => {
    expect(prompt).toMatch(/call report_emergency at once and say nothing yourself/);
    expect(prompt).toMatch(/You cannot make phone calls\. Never offer to call 911/);
  });

  it("logs needs and topics as soon as they come up", () => {
    expect(prompt).toMatch(/call create_need in that same reply/);
  });
});
