import type { Actor } from "@/server/auth/actor";
import { db } from "@/server/db";
import { PropertyMark } from "@/components/property-mark";

/**
 * "Recording in <property>": on pages that create records, the property the new record will belong to,
 * read on the server for this request (the same context the save is checked against). In "All properties"
 * it says so: such a page either asks for a property first or records at organization level.
 */
export async function WorkingPropertyBanner({ actor, organization = false }: { actor: Actor; organization?: boolean }) {
  if (actor.propertyId === undefined) return null;
  if (actor.propertyId === null) {
    return (
      <div className="no-print mb-4 flex items-center gap-3 rounded-lg border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-800" data-working-property="ALL">
        <PropertyMark portfolio size="sm" />
        <p>{organization ? "All properties: this is recorded at organization level (no property)." : "All properties: records here take the property of the unit or record you choose."}</p>
      </div>
    );
  }
  const p = await db.building.findUnique({ where: { id: actor.propertyId }, select: { id: true, code: true, name: true, status: true, logoSha256: true } });
  if (!p) return null;
  return (
    <div className="no-print mb-4 flex items-center gap-3 rounded-lg border border-primary-200 bg-primary-50 px-4 py-2.5 text-sm text-primary-900" data-working-property={p.code ?? p.id}>
      <PropertyMark property={p} size="sm" />
      <p>
        Recording in <b>{p.code ? `${p.code} · ` : ""}{p.name}</b>
        {p.status !== "ACTIVE" && <span className="text-amber-800">{` (${p.status.toLowerCase()})`}</span>}. To record for another property, switch it in the top bar first.
      </p>
    </div>
  );
}
