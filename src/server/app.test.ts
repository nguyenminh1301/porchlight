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
    app = await buildApp({ config });
    const response = await app.inject({ method: "GET", url: "/api/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "ok", service: "porchlight", llmProfile: "dev" });
  });
});

describe("dashboard serving", () => {
  it("serves the app shell for client routes", async () => {
    app = await buildApp({ config, webRoot: makeWebRoot() });
    const response = await app.inject({ method: "GET", url: "/residents/maggie" });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("<title>Porchlight</title>");
  });

  it("returns JSON 404 for unknown API paths", async () => {
    app = await buildApp({ config, webRoot: makeWebRoot() });
    const response = await app.inject({ method: "GET", url: "/api/nope" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Not found" });
  });

  it("serves only the API when the dashboard is not built", async () => {
    app = await buildApp({ config, webRoot: "/does/not/exist" });
    const response = await app.inject({ method: "GET", url: "/" });
    expect(response.statusCode).toBe(404);
  });
});
