import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { loadSampleData, readSampleFile } from "./db/seed.js";
import { seedSettings } from "./db/settings.js";

const config = loadConfig();
const webRoot = fileURLToPath(new URL("../web", import.meta.url));
const samplePath = fileURLToPath(new URL("../../seed/sample.json", import.meta.url));

const db = openDatabase(config.DATABASE_PATH);
seedSettings(db);
const residents = db.prepare("SELECT count(*) AS n FROM residents").get() as { n: number };
if (config.SEED_SAMPLE_DATA && residents.n === 0) loadSampleData(db, readSampleFile(samplePath));

const app = await buildApp({ config, webRoot, db, samplePath });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await app.close();
  db.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: config.PORT, host: config.HOST });
