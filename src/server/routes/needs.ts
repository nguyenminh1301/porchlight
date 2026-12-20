import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { transaction, type Database } from "../db/database.js";

const assignBody = z.object({ volunteerId: z.string().trim().min(1).max(40) });

/** Coordinator actions on needs. */
export async function registerNeedRoutes(app: FastifyInstance, { db, now }: { db: Database; now: () => Date }): Promise<void> {
  /** The coordinator confirms a student for a need, for example after a phone call with them. */
  app.post<{ Params: { id: string } }>("/api/needs/:id/assign", async (request, reply) => {
    const body = assignBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "volunteerId is required" });
    const need = db.prepare("SELECT id, status FROM needs WHERE id = ?").get(request.params.id) as { id: string; status: string } | undefined;
    if (!need) return reply.code(404).send({ error: "Unknown need" });
    if (!["open", "offered"].includes(need.status)) return reply.code(409).send({ error: "This need already has a student" });
    const volunteer = db.prepare("SELECT id FROM volunteers WHERE id = ? AND active = 1").get(body.data.volunteerId);
    if (!volunteer) return reply.code(404).send({ error: "Unknown volunteer" });

    const at = now().toISOString();
    transaction(db, () => {
      const offered = db.prepare("SELECT id FROM assignments WHERE need_id = ? AND volunteer_id = ? AND status = 'offered'").get(need.id, body.data.volunteerId) as
        | { id: string }
        | undefined;
      // Any other open offer on this need is withdrawn.
      db.prepare("UPDATE assignments SET status = 'withdrawn', responded_at = ? WHERE need_id = ? AND status = 'offered' AND volunteer_id != ?").run(at, need.id, body.data.volunteerId);
      if (offered) db.prepare("UPDATE assignments SET status = 'accepted', responded_at = ? WHERE id = ?").run(at, offered.id);
      else
        db.prepare(
          "INSERT INTO assignments (id, need_id, volunteer_id, status, reasons, offered_at, responded_at, times_out) VALUES (?, ?, ?, 'accepted', '[\"Assigned by the coordinator\"]', ?, ?, 0)",
        ).run(`a-${randomUUID()}`, need.id, body.data.volunteerId, at, at);
      db.prepare("UPDATE needs SET status = 'assigned' WHERE id = ?").run(need.id);
    });
    return { ok: true };
  });
}
