import Link from "next/link";
import { Building2, Plus } from "lucide-react";
import { requirePage } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { findBuilding } from "@/server/services/common";
import { listUnits, unitRegistration, type UnitFilter } from "@/server/services/property";
import { RegistrationProgress } from "./registration-progress";
import { OCCUPANCY_LABELS, type Occupancy } from "@/server/services/occupancy";
import { Badge, ButtonLink, Card, FilterBar, FilterInput, FilterSelect, FilterSubmit, Money, PageHeader, Pagination, Table, Td } from "@/components/ui";
import { paginate, queryWithoutPage } from "@/lib/paginate";
import { occupancyTone } from "./labels";
import { RowActions, type RowAction } from "@/components/row-actions";
import { NoBuilding } from "@/components/no-building";
import type { Actor } from "@/server/auth/actor";

export const metadata = { title: "Units" };

export default async function UnitsPage({ searchParams }: PageProps<"/units">) {
  const actor = await requirePage("units.view");
  if (!(await findBuilding())) return <NoBuilding actor={actor} title="Unit register" />;
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const occupancy = (typeof sp.occupancy === "string" && (sp.occupancy in OCCUPANCY_LABELS || sp.occupancy === "OCCUPIED" || sp.occupancy === "RETIRED") ? sp.occupancy : "") as UnitFilter;
  const [all, registration] = await Promise.all([listUnits(actor, { q, occupancy }), unitRegistration(actor)]);
  const { items: units, ...pg } = paginate(all, sp.page);
  const showRent = can(actor.role, "agreements.view");
  const linkAccounts = can(actor.role, "accounts.view");
  const person = (p: { id: string; displayName: string } | null) =>
    !p ? "—" : linkAccounts ? <Link className="hover:underline" href={`/accounts/${p.id}`}>{p.displayName}</Link> : p.displayName;

  return (
    <>
      <PageHeader
        title="Unit register"
        icon={Building2}
        description="Every unit with its current occupancy, derived from the agreements in force today."
        actions={can(actor.role, "units.manage") ? <ButtonLink href="/units/new" icon={Plus}>Add unit</ButtonLink> : null}
      />
      <RegistrationProgress progress={registration} canConfigure={can(actor.role, "settings.manage")} canAddUnits={can(actor.role, "units.manage")} className="mb-6" />
      <Card>
        <FilterBar>
          <FilterInput label="Search" name="q" defaultValue={q} placeholder="Unit number or type" />
          <FilterSelect label="Status" name="occupancy" defaultValue={occupancy} options={[{ value: "", label: "All units" }, { value: "OCCUPIED", label: "Occupied (any)" }, ...Object.entries(OCCUPANCY_LABELS).map(([value, label]) => ({ value, label })), { value: "RETIRED", label: "Retired (not in use)" }]} />
          <FilterSubmit />
        </FilterBar>
        <Table head={["Unit", "Floor", "Type", "Status", "Tenant", "Owner", ...(showRent ? ["Monthly rent"] : []), <span key="a" className="sr-only">Actions</span>]} empty={q || occupancy ? "No units match these filters." : "No units yet. Add the building's units to get started."}>
          {units.map((u) => (
            <tr key={u.id} className={u.isActive ? "" : "opacity-60"}>
              <Td>
                <Link href={`/units/${u.id}`} className="font-medium text-primary-600 hover:underline">{u.unitNumber}</Link>
                {!u.isActive && <span className="ml-2 text-xs text-slate-500">(retired)</span>}
              </Td>
              <Td>{u.floor ?? "—"}</Td>
              <Td>{u.unitType ?? "—"}</Td>
              <Td><StatusLink unit={u} target={statusTarget(actor, u)} /></Td>
              <Td>{person(u.tenant)}</Td>
              <Td>{person(u.owner)}</Td>
              {showRent && <Td><Money cents={u.monthlyRent} /></Td>}
              <Td className="w-px text-right"><RowActions label={`Actions for unit ${u.unitNumber}`} items={unitActions(actor, u)} /></Td>
            </tr>
          ))}
        </Table>
        <Pagination {...pg} path="/units" query={queryWithoutPage(sp)} />
      </Card>
    </>
  );
}

type UnitRow = { id: string; unitNumber: string; isActive: boolean; occupancy: Occupancy; tenant: { id: string } | null; owner: { id: string } | null };

/**
 * Where a unit's status badge leads. The tenant and owner are those of the agreements in force today
 * (listUnits), never an expired or cancelled one. Anything unexpected, or a role that may not open the
 * target, falls back to the unit's own page, which every role here can view.
 */
function statusTarget(actor: Actor, u: UnitRow): { href: string; title: string } {
  const unitPage = { href: `/units/${u.id}`, title: u.isActive ? "View unit details" : "View retired unit" };
  if (!u.isActive) return unitPage;
  const accounts = can(actor.role, "accounts.view");
  switch (u.occupancy) {
    case "VACANT":
      // Registering an account also records its agreement: both permissions are needed (as on Add New Account).
      return can(actor.role, "accounts.manage") && can(actor.role, "agreements.manage") ? { href: `/accounts/new?unitId=${u.id}`, title: "Open vacant unit registration" } : unitPage;
    case "RENTED":
    case "RENTED_OWNER_UNIT":
      return accounts && u.tenant ? { href: `/accounts/${u.tenant.id}`, title: "View tenant account" } : unitPage;
    case "OWNER_HELD":
    case "OWNER_MANAGED":
      return accounts && u.owner ? { href: `/accounts/${u.owner.id}`, title: "View owner account" } : unitPage;
    default:
      return unitPage;
  }
}

/** The status badge as one link (the whole badge is the target), in its usual colour. */
function StatusLink({ unit: u, target }: { unit: UnitRow; target: { href: string; title: string } }) {
  const label = OCCUPANCY_LABELS[u.occupancy];
  return (
    <Link
      href={target.href}
      title={target.title}
      aria-label={`Unit ${u.unitNumber}: ${label}. ${target.title}`}
      data-unit-status={u.occupancy}
      className="inline-flex cursor-pointer rounded-full transition hover:-translate-y-px hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 focus-visible:outline-none"
    >
      <Badge tone={occupancyTone(u.occupancy)}>{label}</Badge>
    </Link>
  );
}

/** Units are never deleted (agreements, invoices and work orders refer to them): a unit no longer used is retired (F54). */
function unitActions(actor: Actor, u: { id: string; unitNumber: string; isActive: boolean }): RowAction[] {
  const href = `/units/${u.id}`;
  const items: RowAction[] = [{ label: "View unit", href }];
  if (can(actor.role, "units.manage")) {
    items.push({ label: "Edit unit", href: `${href}#edit` });
    items.push(u.isActive ? { label: "Retire unit", href: `${href}#edit` } : { label: "Return to use", href: `${href}#edit` });
  }
  if (u.isActive && can(actor.role, "agreements.manage")) items.push({ label: "New agreement", href: `/agreements/new?unitId=${u.id}` });
  items.push({ label: "Delete unit", unavailable: "Units are kept for their agreements, invoices and work orders. Retire a unit that is no longer used." });
  return items;
}
