import { listBlocks } from "@/server/services/properties";
import { WorkingPropertyBanner } from "@/components/working-property-banner";
import { requirePage } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { findBuilding } from "@/server/services/common";
import { unitRegistration, unitTypeOptions } from "@/server/services/property";
import { MAX_DOCUMENT_BYTES } from "@/server/storage";
import { PageHeader } from "@/components/ui";
import { NoBuilding } from "@/components/no-building";
import { formatMonth, monthStart, todayISO } from "@/lib/dates";
import { RegisterForm } from "./register-form";

export const metadata = { title: "Register Unit & Account" };

/**
 * Register Unit & Account: a unit, and its tenant or owner with the agreement, in one workflow. Who
 * may do what is unchanged: registering a unit needs units.manage; adding the account with it also
 * needs the Add Account permissions (checked again on the server when saving).
 */
export default async function RegisterUnitPage() {
  const actor = await requirePage("units.manage");
  const building = await findBuilding(actor);
  if (!building) return <NoBuilding actor={actor} title="Register Unit & Account" path="/units/new" />;
  const [registration, unitTypes, blocks] = await Promise.all([unitRegistration(actor), unitTypeOptions(), listBlocks(actor, building.id, { activeOnly: true })]);
  return (
    <>
      <PageHeader title="Register Unit & Account" description="Register a unit and its tenant or owner in one step." back={{ href: "/units", label: "Units" }} />
      <WorkingPropertyBanner actor={actor} />
      <RegisterForm
        propertyName={building.name}
        buildingName={`${building.code ? `${building.code} · ` : ""}${building.name}`}
        blocks={blocks.map((b) => ({ id: b.id, name: b.name }))}
        capacity={registration}
        canAccount={can(actor.role, "accounts.manage") && can(actor.role, "agreements.manage")}
        canEditSensitive={can(actor.role, "accounts.view_sensitive")}
        maxBytes={MAX_DOCUMENT_BYTES}
        billMonth={can(actor.role, "billing.issue") ? formatMonth(monthStart(todayISO())) : null}
        unitTypes={unitTypes}
        canAddType={can(actor.role, "units.manage")}
      />
    </>
  );
}
