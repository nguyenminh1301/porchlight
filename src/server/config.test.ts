import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

describe("loadConfig", () => {
  it("uses defaults when nothing is set", () => {
    const config = loadConfig({});
    expect(config.PORT).toBe(3000);
    expect(config.LLM_PROFILE).toBe("dev");
  });

  it("reads the port Render provides", () => {
    expect(loadConfig({ PORT: "10000" }).PORT).toBe(10000);
  });

  it("rejects an unknown LLM profile", () => {
    expect(() => loadConfig({ LLM_PROFILE: "turbo" })).toThrow(/LLM_PROFILE/);
  });
});
