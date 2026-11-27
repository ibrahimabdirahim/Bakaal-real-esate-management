// Payment reminders (Messages page): one per account and property (multi-property, 2026-11-26). An account
// owing in two properties gets two reminders, each with that property's invoices and signed by it.

export interface ReminderInvoice {
  party: { id: string; displayName: string };
  propertyId: string;
}

export interface ReminderProperty {
  id: string;
  code: string | null;
  name: string;
}

export function groupReminders<I extends ReminderInvoice>(invoices: I[], properties: Map<string, ReminderProperty>) {
  const groups = new Map<string, { id: string; key: string; name: string; property: ReminderProperty | undefined; invoices: I[] }>();
  for (const i of invoices) {
    const key = `${i.party.id}:${i.propertyId}`;
    const row = groups.get(key) ?? { id: i.party.id, key, name: i.party.displayName, property: properties.get(i.propertyId), invoices: [] };
    row.invoices.push(i);
    groups.set(key, row);
  }
  return [...groups.values()];
}

/** Who signs a reminder: the property the invoices belong to (the company name only if it is unknown). */
export const reminderSignature = (p: ReminderProperty | undefined) => p?.name ?? "Bakaal Real Estate Management";
