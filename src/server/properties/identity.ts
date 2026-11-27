// The property identity of what the actor is looking at (multi-property, 2026-11-25): read from the
// database every time, never from the page or a hard-coded name. Used by reports, exports and print views.
import type { Actor } from "@/server/auth/actor";
import type { ReportProperty } from "@/lib/report-doc";
import { accessibleProperties } from "@/server/properties/access";
import { findBuilding } from "@/server/services/common";

/** The selected property; "All properties" (the reader's accessible ones) in portfolio mode. */
export async function propertyIdentity(actor: Actor): Promise<ReportProperty> {
  if (actor.propertyId === null) {
    const count = (await accessibleProperties(actor)).length;
    return { scope: "PORTFOLIO", name: "All properties", code: null, address: null, count };
  }
  const b = await findBuilding(actor);
  if (!b) return { scope: "PROPERTY", name: "No property", code: null, address: null };
  return identityOf(b);
}

type PropertyRow = { id: string; name: string; code: string | null; address: string | null; city: string | null; country: string | null; contactPhone: string | null; contactEmail: string | null; logoSha256: string | null };

/** The identity of one known property (a record's own property, e.g. an invoice's or a receipt's). */
export function identityOf(b: PropertyRow): ReportProperty {
  return { scope: "PROPERTY", id: b.id, name: b.name, code: b.code ?? null, address: b.address ?? null, city: b.city ?? null, country: b.country ?? null, contactPhone: b.contactPhone ?? null, contactEmail: b.contactEmail ?? null, logoSha256: b.logoSha256 ?? null };
}
