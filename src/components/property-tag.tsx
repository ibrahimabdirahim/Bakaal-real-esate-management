import { db } from "@/server/db";
import type { Actor } from "@/server/auth/actor";

/**
 * Short property labels (code, else name) for list rows, used only in "All properties" mode: within a
 * selected property every row belongs to it, so the label would be noise. Null when no label is needed.
 */
export async function propertyLabels(actor: Actor): Promise<Map<string, string> | null> {
  if (actor.propertyId !== null) return null;
  const rows = await db.building.findMany({ select: { id: true, code: true, name: true } });
  return new Map(rows.map((b) => [b.id, b.code ?? b.name]));
}
