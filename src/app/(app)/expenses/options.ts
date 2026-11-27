import { db } from "@/server/db";
import type { Actor } from "@/server/auth/actor";
import { accessibleProperties, hasOrganizationAccess, propertyWhere } from "@/server/properties/access";

/**
 * Choices for the expense form. Salaries have their own form (Staff → Salary Payments). Work orders are
 * limited to the property in context (multi-property). Organization-wide staff may instead record an
 * organization (head-office) expense and share it across properties (decision D10).
 */
export async function expenseFormOptions(actor: Actor) {
  // Organization (head-office) expenses: organization-wide staff, with a property selected ("All properties" is
  // read-only, decision 2026-11-26). The expense itself still has no property; it may be shared by explicit amounts.
  const organization = typeof actor.propertyId === "string" && hasOrganizationAccess(actor);
  const workOrders = await db.workOrder.findMany({ where: propertyWhere(actor), select: { id: true, number: true, title: true }, orderBy: { createdAt: "desc" }, take: 100 });
  const shareProperties = organization ? (await accessibleProperties(actor)).map((p) => ({ id: p.id, label: `${p.code ? `${p.code} · ` : ""}${p.name}` })) : [];
  return { workOrders: workOrders.map((w) => ({ value: w.id, label: `${w.number} — ${w.title}` })), organization, shareProperties };
}
