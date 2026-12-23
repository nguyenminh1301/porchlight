import { describe, expect, it } from "vitest";
import { Dialer } from "../calls/dialer.js";
import { loadConfig } from "../config.js";
import { LogOnlySmsSender } from "../sms/sender.js";
import { silentLogger } from "../testing/fake-llm.js";
import { seededDb } from "../testing/seeded-db.js";
import { getResidentContext } from "../care/context.js";
import { readSettings, updateSettings } from "../db/settings.js";
import { SampleForecast } from "../weather/forecast.js";
import { latestForecast } from "../weather/state.js";
import { systemPrompt } from "../voice/prompt.js";
import { runSchedulerTick } from "./scheduler.js";

const NOW = new Date("2026-12-18T00:14:00Z");
const ZONE = "America/Toronto";

function deps(env: Record<string, string> = { NODE_ENV: "test" }, placed: unknown[] = []) {
  const db = seededDb(NOW);
  const config = loadConfig(env);
  const dialer = new Dialer(config, db, async (request) => {
    placed.push(request);
    return `CA${placed.length}`;
  });
  return {
    db,
    sms: new LogOnlySmsSender(),
    dialer,
    weather: new SampleForecast(ZONE, () => NOW),
    logger: { ...silentLogger, info: () => undefined },
    now: () => NOW,
    autoDial: false,
  };
}

describe("runSchedulerTick", () => {
  it("saves the forecast, sets care levels and books the cold-snap calls", async () => {
    const d = deps();
    const result = await runSchedulerTick(d);
    expect(latestForecast(d.db)).toMatchObject({ minNext48hC: -11, source: "sample" });
    expect(d.db.prepare("SELECT care_level FROM residents WHERE id = 'maggie'").get()).toEqual({ care_level: "red" });
    expect(result.coldSnapCalls.sort()).toEqual(["agnes", "lan", "maggie", "raj"]);
    expect(result.dialled).toBe(0);
  });

  it("dials due calls only when auto-dial is on and phones are set up", async () => {
    const placed: unknown[] = [];
    const d = deps(
      {
        NODE_ENV: "test",
        PUBLIC_BASE_URL: "https://porchlight.test",
        TWILIO_ACCOUNT_SID: "AC_test",
        TWILIO_AUTH_TOKEN: "token",
        TWILIO_PHONE_NUMBER: "+15550100000",
        DEMO_DIAL_TO: "+15550100001",
      },
      placed,
    );
    d.db.prepare("UPDATE calls SET scheduled_for = ? WHERE resident_id = 'walt' AND status = 'scheduled'").run(new Date(NOW.getTime() - 60_000).toISOString());
    expect((await runSchedulerTick(d)).dialled).toBe(0);
    expect((await runSchedulerTick({ ...d, autoDial: true })).dialled).toBe(1);
    expect(placed).toHaveLength(1);
    expect(d.db.prepare("SELECT status FROM calls WHERE resident_id = 'walt' AND provider_sid = 'CA1'").get()).toEqual({ status: "dialing" });
  });

  it("puts warmth first and mentions the cold in the agent's brief", async () => {
    const d = deps();
    updateSettings(d.db, { checkinSlots: ["food", "warmth", "mood"] });
    const before = getResidentContext(d.db, "walt", readSettings(d.db));
    expect(before.checkinSlots[0]).toBe("food");
    await runSchedulerTick(d);
    const context = getResidentContext(d.db, "walt", readSettings(d.db));
    expect(context.checkinSlots).toEqual(["warmth", "food", "mood"]);
    const prompt = systemPrompt({ persona: { clubName: "Elm Street Student Club", residentPreferredName: "Walt" }, context });
    expect(prompt).toContain("Ask about warmth first");
  });
});
