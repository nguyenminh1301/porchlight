import { fileURLToPath } from "node:url";
import { openDatabase, type Database } from "../db/database.js";
import { loadSampleData, readSampleFile } from "../db/seed.js";

export const samplePath = fileURLToPath(new URL("../../../seed/sample.json", import.meta.url));
const sample = readSampleFile(samplePath);

/** A fresh in-memory database with the demo data, Day 0 = Thursday 2026-12-17. */
export function seededDb(now = new Date("2026-12-18T00:20:00Z")): Database {
  const db = openDatabase(":memory:");
  loadSampleData(db, sample, { now });
  return db;
}
