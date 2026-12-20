import { REAL_NEED } from "../calls/repository.js";
import type { FastifyInstance } from "fastify";
import { json, type Database } from "../db/database.js";

/** The residents the simulator offers, in the order of the design. */
export const SIMULATOR_RESIDENTS = ["walt", "maggie", "lan", "raj"];

interface ResidentCard {
  id: string;
  /** Preferred name with the family name, as the designs show it ("Walt Brennan"). */
  displayName: string;
  name: string;
  preferredName: string;
  area: string;
  tagline: string | null;
  photoKey: string | null;
  careLevel: "green" | "yellow" | "red";
  careReasons: string[];
}

function residentCards(db: Database, ids: string[]): ResidentCard[] {
  const rows = db
    .prepare(
      `SELECT id, name, preferred_name, area_label, tagline, photo_key, care_level, care_reasons FROM residents
       WHERE id IN (${ids.map(() => "?").join(",")})`,
    )
    .all(...ids) as Array<{
    id: string;
    name: string;
    preferred_name: string;
    area_label: string;
    tagline: string | null;
    photo_key: string | null;
    care_level: ResidentCard["careLevel"];
    care_reasons: string;
  }>;
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    return [
      {
        id: row.id,
        displayName: `${row.preferred_name} ${row.name.split(" ").slice(-1)[0] ?? ""}`.trim(),
        name: row.name,
        preferredName: row.preferred_name,
        area: row.area_label,
        tagline: row.tagline,
        photoKey: row.photo_key,
        careLevel: row.care_level,
        careReasons: json.parse<string[]>(row.care_reasons, []),
      },
    ];
  });
}

export async function registerDashboardRoutes(app: FastifyInstance, { db, phoneReady = false }: { db: Database; phoneReady?: boolean }): Promise<void> {
  /** What every screen's frame shows: club, coordinator, the live dot and the needs badge. */
  app.get("/api/shell", async () => {
    const club = db.prepare("SELECT name, coordinator_name FROM clubs LIMIT 1").get() as { name: string; coordinator_name: string } | undefined;
    const waiting = db.prepare(`SELECT count(*) AS n FROM needs WHERE status IN ('open', 'offered') AND ${REAL_NEED}`).get() as { n: number };
    const live = db.prepare("SELECT count(*) AS n FROM calls WHERE status = 'in_progress' AND channel = 'phone'").get() as { n: number };
    return {
      clubName: club?.name ?? "Porchlight",
      coordinatorName: club?.coordinator_name ?? "",
      needsWaiting: waiting.n,
      liveCall: live.n > 0,
      /** True when this server can place a real call to the demo phone. */
      phoneReady,
    };
  });

  app.get("/api/simulator/residents", async () => ({ residents: residentCards(db, SIMULATOR_RESIDENTS) }));
}
