import { openDatabase } from "./db/database.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig({ NODE_ENV: "test" });
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function makeWebRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "porchlight-web-"));
  writeFileSync(join(root, "index.html"), "<!doctype html><title>Porchlight</title>");
  return root;
}

describe("health endpoint", () => {
  it("answers ok with the active LLM profile", async () => {
    app = await buildApp({ db: openDatabase(":memory:"), config });
    const response = await app.inject({ method: "GET", url: "/api/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "ok", service: "porchlight", llmProfile: "dev" });
  });
});

describe("dashboard serving", () => {
  it("serves the app shell for client routes", async () => {
    app = await buildApp({ db: openDatabase(":memory:"), config, webRoot: makeWebRoot() });
    const response = await app.inject({ method: "GET", url: "/residents/maggie" });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("<title>Porchlight</title>");
  });

  it("returns JSON 404 for unknown API paths", async () => {
    app = await buildApp({ db: openDatabase(":memory:"), config, webRoot: makeWebRoot() });
    const response = await app.inject({ method: "GET", url: "/api/nope" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Not found" });
  });

  it("serves only the API when the dashboard is not built", async () => {
    app = await buildApp({ db: openDatabase(":memory:"), config, webRoot: "/does/not/exist" });
    const response = await app.inject({ method: "GET", url: "/" });
    expect(response.statusCode).toBe(404);
  });
});

describe("demo reset", () => {
  it("reloads the sample data", async () => {
    const samplePath = new URL("../../seed/sample.json", import.meta.url).pathname;
    const db = openDatabase(":memory:");
    app = await buildApp({ config, db, samplePath });
    const response = await app.inject({ method: "POST", url: "/api/demo/reset" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toHaveProperty("dayZero");
    expect((db.prepare("SELECT count(*) n FROM residents").get() as { n: number }).n).toBe(24);
  });
});

describe("dashboard data", () => {
  it("serves the frame counts and the simulator residents", async () => {
    const { seededDb } = await import("./testing/seeded-db.js");
    app = await buildApp({ config, db: seededDb() });
    const shell = (await app.inject({ method: "GET", url: "/api/shell" })).json();
    expect(shell).toEqual({ clubName: "Elm Street Student Club", coordinatorName: "Jordan Lee", needsWaiting: 3, liveCall: true, phoneReady: false });
    const sim = (await app.inject({ method: "GET", url: "/api/simulator/residents" })).json() as { residents: Array<{ id: string; tagline: string }> };
    expect(sim.residents.map((r) => r.id)).toEqual(["walt", "maggie", "lan", "raj"]);
    expect(sim.residents[0]?.tagline).toBe("likes hockey");
    expect((sim.residents[0] as unknown as { displayName: string }).displayName).toBe("Walt Brennan");
  });
});
