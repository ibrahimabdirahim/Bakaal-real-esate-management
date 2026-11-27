import { NoBuilding } from "@/components/no-building";
import { WorkingPropertyBanner } from "@/components/working-property-banner";
import { requirePage } from "@/server/auth/session";
import { accountWhere, canAccessProperty } from "@/server/properties/access";
import { can } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { Card, Notice, PageHeader } from "@/components/ui";
import { ManualInvoiceForm } from "./manual-invoice-form";
import { FilePlus2 } from "lucide-react";

export const metadata = { title: "Manual invoice" };

export default async function NewManualInvoicePage({ searchParams }: PageProps<"/invoices/new">) {
  const actor = await requirePage("invoices.create_manual");
  // "All properties" is read-only: choose the property first (decision 2026-11-26).
  if (actor.propertyId === null) return <NoBuilding actor={actor} title="Create invoice" path="/invoices/new" back={{ href: "/invoices", label: "Invoices" }} />;
  const sp = await searchParams;
  const agreementId = typeof sp.agreementId === "string" ? sp.agreementId : null;
  const found = agreementId ? await db.agreement.findUnique({ where: { id: agreementId }, include: { unit: true, party: true } }) : null;
  // Multi-property: an agreement of a property the actor may not reach is treated as not given.
  const agreement = found && canAccessProperty(actor, found.buildingId) ? found : null;
  const parties = await db.party.findMany({ where: { archivedAt: null, ...accountWhere(actor) }, select: { id: true, displayName: true }, orderBy: { displayName: "asc" } });

  return (
    <>
      <PageHeader icon={FilePlus2} title={agreement?.status === "ENDED" ? "Final settlement invoice" : "Create invoice"} back={{ href: "/invoices", label: "Invoices" }} />
      <WorkingPropertyBanner actor={actor} />
      <div className="mb-4">
        <Notice tone="blue">
          Use only for charges that are authorised by an agreement or approved decision — for example a final settlement after an agreement ends. Do not invent late fees,
          proration or deposits. {can(actor.role, "invoices.issue_manual") ? "It is issued when you save it and adds to the account's outstanding balance; issued invoices are corrected with credit notes, never edited." : "The draft must then be reviewed and issued by a finance officer or administrator."}
        </Notice>
      </div>
      <Card>
        <ManualInvoiceForm
          parties={parties.map((p) => ({ value: p.id, label: p.displayName }))}
          defaultPartyId={typeof sp.partyId === "string" ? sp.partyId : ""}
          canIssue={can(actor.role, "invoices.issue_manual")}
          defaults={agreement ? { agreementId: agreement.id, unitId: agreement.unitId, partyId: agreement.partyId, label: `${agreement.type.toLowerCase()} agreement, unit ${agreement.unit.unitNumber} — ${agreement.party.displayName}` } : null}
        />
      </Card>
    </>
  );
}
