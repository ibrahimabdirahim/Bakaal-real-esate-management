import { NoBuilding } from "@/components/no-building";
import { WorkingPropertyBanner } from "@/components/working-property-banner";
import { requirePage } from "@/server/auth/session";
import { accountWhere, propertyWhere } from "@/server/properties/access";
import { db } from "@/server/db";
import { ButtonLink, Card, Notice, PageHeader } from "@/components/ui";
import { AgreementForm } from "../agreement-form";
import { createAgreementAction } from "../actions";
import { FileSignature } from "lucide-react";
import { READINESS } from "@/lib/move-out";

export const metadata = { title: "New agreement" };

export default async function NewAgreementPage({ searchParams }: PageProps<"/agreements/new">) {
  const actor = await requirePage("agreements.manage");
  // "All properties" is read-only: choose the property first (decision 2026-11-26).
  if (actor.propertyId === null) return <NoBuilding actor={actor} title="New agreement" path="/agreements/new" back={{ href: "/accounts", label: "Accounts" }} />;
  const sp = await searchParams;
  const [units, parties] = await Promise.all([
    db.unit.findMany({ where: { isActive: true, ...propertyWhere(actor) }, select: { id: true, unitNumber: true, unitType: true, readiness: true } }),
    db.party.findMany({ where: { archivedAt: null, ...accountWhere(actor) }, select: { id: true, displayName: true }, orderBy: { displayName: "asc" } }),
  ]);
  units.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));

  return (
    <>
      <PageHeader icon={FileSignature} title="New agreement" back={typeof sp.partyId === "string" ? { href: `/accounts/${sp.partyId}?tab=agreement`, label: "Account" } : { href: "/accounts", label: "Accounts" }} />
      <WorkingPropertyBanner actor={actor} />
      {units.length === 0 || parties.length === 0 ? (
        <Notice>
          You need at least one unit and one account first.{" "}
          <span className="inline-flex gap-2"><ButtonLink variant="secondary" href="/units/new">Add unit</ButtonLink><ButtonLink variant="secondary" href="/accounts/new">Add account</ButtonLink></span>
        </Notice>
      ) : (
        <Card>
          <AgreementForm
            action={createAgreementAction}
            units={units.map((u) => ({ value: u.id, label: `${u.unitNumber}${u.unitType ? ` — ${u.unitType}` : ""}` }))}
            parties={parties.map((p) => ({ value: p.id, label: p.displayName }))}
            defaults={{ unitId: typeof sp.unitId === "string" ? sp.unitId : undefined, partyId: typeof sp.partyId === "string" ? sp.partyId : undefined }}
            notReady={Object.fromEntries(units.filter((u) => u.readiness && u.readiness !== "READY").map((u) => [u.id, { unitNumber: u.unitNumber, readiness: READINESS[u.readiness!] }]))}
          />
        </Card>
      )}
    </>
  );
}
