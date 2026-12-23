import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";
import { createClock } from "./clock.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { loadSampleData, readSampleFile } from "./db/seed.js";
import { seedSettings } from "./db/settings.js";

const config = loadConfig();
const webRoot = fileURLToPath(new URL("../web", import.meta.url));
const samplePath = fileURLToPath(new URL("../../seed/sample.json", import.meta.url));

const db = openDatabase(config.DATABASE_PATH);
seedSettings(db);
const sample = readSampleFile(samplePath);
const now = createClock(config, sample.club.timezone);
const residents = db.prepare("SELECT count(*) AS n FROM residents").get() as { n: number };
if (config.SEED_SAMPLE_DATA && residents.n === 0) loadSampleData(db, sample, { now: now() });

const app = await buildApp({ config, webRoot, db, samplePath, now, runScheduler: true });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await app.close();
  db.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: config.PORT, host: config.HOST });
