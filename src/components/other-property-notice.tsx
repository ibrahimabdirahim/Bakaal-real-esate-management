import type { Actor } from "@/server/auth/actor";
import { db } from "@/server/db";
import { switchPropertyAction } from "@/app/(app)/properties/actions";
import { PropertyMark } from "@/components/property-mark";
import { ALL_PROPERTIES_READ_ONLY } from "@/server/properties/access";

/**
 * Shown on a record or property-administration page whose property is not the one selected in the top bar
 * (opened from a link, the browser history or another tab), or while "All properties" (read-only) is
 * selected. The page can be read; changes are refused on the server until the user switches to its
 * property on purpose, which this notice offers (staying on the page).
 */
export async function OtherPropertyNotice({ actor, propertyId, path, what = "record" }: { actor: Actor; propertyId: string | null | undefined; path: string; what?: string }) {
  if (!propertyId || actor.propertyId === undefined || actor.propertyId === propertyId) return null;
  const [own, selected] = await Promise.all([
    db.building.findUnique({ where: { id: propertyId }, select: { id: true, code: true, name: true, logoSha256: true } }),
    actor.propertyId ? db.building.findUnique({ where: { id: actor.propertyId }, select: { code: true, name: true } }) : null,
  ]);
  if (!own) return null;
  const label = (b: { code: string | null; name: string }) => `${b.code ? `${b.code} · ` : ""}${b.name}`;
  return (
    <div className="no-print mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status" data-other-property={own.code ?? own.id} data-context-mismatch={actor.propertyId === null ? "ALL" : "OTHER"}>
      <PropertyMark property={own} size="sm" />
      <p className="min-w-0 flex-1">
        {actor.propertyId === null ? (
          <>
            {ALL_PROPERTIES_READ_ONLY} This {what} belongs to <b>{label(own)}</b>.
          </>
        ) : (
          <>
            This {what} belongs to <b>{label(own)}</b>, but <b>{selected ? label(selected) : "another property"}</b> is selected. You can read it here; to change it, switch to its property first.
          </>
        )}
      </p>
      <form action={switchPropertyAction}>
        <input type="hidden" name="propertyId" value={own.id} />
        <input type="hidden" name="returnTo" value={path} />
        <input type="hidden" name="keep" value="1" />
        <button className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-medium hover:bg-amber-100">{`Switch to ${own.code ?? own.name}`}</button>
      </form>
    </div>
  );
}
