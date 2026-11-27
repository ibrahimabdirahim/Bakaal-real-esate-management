import type { Actor } from "@/server/auth/actor";
import { accessibleProperties, ALL_PROPERTIES_READ_ONLY } from "@/server/properties/access";
import { switchPropertyAction } from "@/app/(app)/properties/actions";
import { PropertyMark } from "@/components/property-mark";

/**
 * "All properties" is read-only (decision 2026-11-26). Shown where an operational action was asked for:
 * the rule in plain words, and one button per property the user may work in, which selects it and returns
 * to this page.
 */
export async function SelectPropertyPrompt({ actor, path }: { actor: Actor; path?: string }) {
  const properties = (await accessibleProperties(actor)).filter((p) => p.status !== "ARCHIVED");
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900" role="status" data-select-property>
      <p className="font-medium">{ALL_PROPERTIES_READ_ONLY}</p>
      <p className="mt-1 text-amber-800">Choose the property to work in:</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {properties.map((p) => (
          <form key={p.id} action={switchPropertyAction}>
            <input type="hidden" name="propertyId" value={p.id} />
            <input type="hidden" name="returnTo" value={path ?? "/"} />
            {path && <input type="hidden" name="keep" value="1" />}
            <button className="flex items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2 font-medium text-ink hover:bg-amber-100">
              <PropertyMark property={p} size="xs" />
              {`${p.code ? `${p.code} · ` : ""}${p.name}`}
            </button>
          </form>
        ))}
        {properties.length === 0 && <p>No property is available to you.</p>}
      </div>
    </div>
  );
}
