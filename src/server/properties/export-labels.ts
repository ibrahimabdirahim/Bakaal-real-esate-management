// Per-row property labels for portfolio ("All properties") exports: the code (else name) of each record's
// own property, read from the database by record id. Within one property every row is that property's.
import { db } from "@/server/db";
import type { Actor } from "@/server/auth/actor";
import { propertyWhere } from "@/server/properties/access";

type Kind = "unit" | "invoice" | "payment" | "expense" | "agreement";

/** Only records in the actor's scope are labelled (the ids come from scoped reports; checked again here). */
export async function rowPropertyLabels(actor: Actor, kind: Kind, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const select = { id: true, building: { select: { code: true, name: true } } } as const;
  const rows: { id: string; building: { code: string | null; name: string } | null }[] =
    kind === "unit"
      ? await db.unit.findMany({ where: { ...propertyWhere(actor), id: { in: unique } }, select })
      : kind === "invoice"
        ? await db.invoice.findMany({ where: { ...propertyWhere(actor), id: { in: unique } }, select })
        : kind === "payment"
          ? await db.payment.findMany({ where: { ...propertyWhere(actor), id: { in: unique } }, select })
          : kind === "agreement"
            ? await db.agreement.findMany({ where: { ...propertyWhere(actor), id: { in: unique } }, select })
            : await db.expense.findMany({ where: { ...propertyWhere(actor), id: { in: unique } }, select });
  // An organization expense has no property.
  return new Map(rows.map((r) => [r.id, r.building ? (r.building.code ?? r.building.name) : "Organization"]));
}
