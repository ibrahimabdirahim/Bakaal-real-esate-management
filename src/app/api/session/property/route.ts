import { getActor } from "@/server/auth/session";
import { db } from "@/server/db";

// The property context this browser's next request would use (the validated cookie), for the stale-tab
// watcher (property-context-watcher.tsx). Read-only; reveals only the user's own selection.
export async function GET() {
  const actor = await getActor();
  if (!actor) return Response.json({ error: "Not signed in" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const id = actor.propertyId ?? null;
  const b = id ? await db.building.findUnique({ where: { id }, select: { code: true, name: true } }) : null;
  return Response.json({ propertyContext: id ?? "ALL", label: b ? `${b.code ? `${b.code} · ` : ""}${b.name}` : "All properties" }, { headers: { "Cache-Control": "no-store" } });
}
