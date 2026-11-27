import { WorkingPropertyBanner } from "@/components/working-property-banner";
import { requirePage } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { findBuilding } from "@/server/services/common";
import { listUnits } from "@/server/services/property";
import { MAX_DOCUMENT_BYTES } from "@/server/storage";
import { OCCUPANCY_LABELS } from "@/server/services/occupancy";
import { Notice, PageHeader } from "@/components/ui";
import { NoBuilding } from "@/components/no-building";
import { createPartyAction } from "../actions";
import { AccountCreateForm } from "./account-create-form";
import { formatMonth, monthStart, todayISO } from "@/lib/dates";
import { READINESS } from "@/lib/move-out";

export const metadata = { title: "Add New Account" };

export default async function NewAccountPage({ searchParams }: PageProps<"/accounts/new">) {
  const actor = await requirePage("accounts.manage");
  const building = await findBuilding(actor);
  if (!building) return <NoBuilding actor={actor} title="Add New Account" path="/accounts/new" />;
  // Every account type creates an agreement, so both permissions are needed (administrators and building managers).
  const canCreateAgreement = can(actor.role, "agreements.manage");
  const units = canCreateAgreement && can(actor.role, "units.view") ? (await listUnits(actor)).filter((u) => u.isActive) : [];
  // Vacant units first; let units stay selectable for future-dated agreements (overlaps are refused on save).
  units.sort((a, b) => Number(a.occupancy !== "VACANT") - Number(b.occupancy !== "VACANT"));
  // Opened from a unit's status in the Unit register (?unitId=…): that unit is chosen already. Only an
  // active unit of this building is accepted, by its id; saving still refuses a unit let for those dates.
  const requested = (await searchParams).unitId;
  const preset = typeof requested === "string" ? units.find((u) => u.id === requested) : undefined;
  return (
    <>
      <PageHeader
        title="Add New Account"
        description="Register the account and its agreement together. Agreements can be viewed and managed later from the account."
        back={{ href: "/accounts", label: "Accounts" }}
      />
      <WorkingPropertyBanner actor={actor} />
      <div className="max-w-4xl">
        {canCreateAgreement && preset && (
          <div className="mb-4" data-preset-unit={preset.id}>
            <Notice tone={preset.occupancy === "VACANT" ? "blue" : "amber"}>
              {`Registering an account for unit ${preset.unitNumber}${preset.unitType ? ` (${preset.unitType})` : ""}, ${building.name}. `}
              {preset.occupancy === "VACANT"
                ? "The unit is selected below; complete the account and agreement details."
                : `This unit is not vacant today (${OCCUPANCY_LABELS[preset.occupancy].toLowerCase()}). An agreement that overlaps the current one will be refused.`}
            </Notice>
          </div>
        )}
        {canCreateAgreement && preset?.readiness && preset.readiness !== "READY" && (
          <div className="mb-4" data-readiness-warning>
            <Notice>{`Unit ${preset.unitNumber} is marked “${READINESS[preset.readiness]}” after its last move-out. You can still register the account; check the unit is ready before the new occupant moves in.`}</Notice>
          </div>
        )}
        {canCreateAgreement && typeof requested === "string" && !preset && (
          <div className="mb-4">
            <Notice tone="amber">The unit in the link was not found among the building&rsquo;s units in use (it may be retired). Choose a unit below.</Notice>
          </div>
        )}
        {canCreateAgreement ? (
          <AccountCreateForm
            propertyName={building.name}
            action={createPartyAction}
            units={units.map((u) => ({ value: u.id, label: `${u.unitNumber}${u.unitType ? ` — ${u.unitType}` : ""} (${OCCUPANCY_LABELS[u.occupancy].toLowerCase()}${u.readiness && u.readiness !== "READY" ? ` · ${READINESS[u.readiness].toLowerCase()}` : ""})` }))}
            initialUnitId={preset?.id}
            canEditSensitive={can(actor.role, "accounts.view_sensitive")}
            maxBytes={MAX_DOCUMENT_BYTES}
            billMonth={can(actor.role, "billing.issue") ? formatMonth(monthStart(todayISO())) : null}
          />
        ) : (
          <Notice>Adding an account also records its agreement, which your role cannot do. Ask a building manager or an administrator.</Notice>
        )}
      </div>
    </>
  );
}
