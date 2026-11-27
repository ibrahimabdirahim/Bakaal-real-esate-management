import Link from "next/link";
import { Building2, CircleCheck, DoorOpen, Plus, Search, Users } from "lucide-react";
import { requirePage } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { findBuilding } from "@/server/services/common";
import { listParties, listUnits, partyBalances, unitRegistration } from "@/server/services/property";
import { OCCUPANCY_LABELS, type Occupancy } from "@/server/services/occupancy";
import { Badge, ButtonLink, Card, FilterPills, Money, Notice, PageHeader, Pagination, Stat, Table, Td } from "@/components/ui";
import { paginate, queryWithoutPage } from "@/lib/paginate";
import { occupancyTone } from "./labels";
import { READINESS } from "@/lib/move-out";
import { startMoveOutAction } from "../move-outs/actions";
import { RowActions, type RowAction } from "@/components/row-actions";
import { NoBuilding } from "@/components/no-building";
import type { Actor } from "@/server/auth/actor";

export const metadata = { title: "Units & Accounts" };

/**
 * The tabs of the register (the `occupancy` address parameter, kept so existing links still work). Each
 * comes from the unit's occupancy today (agreements in force, unchanged); in use and retired units are
 * apart. Renting, Purchased Owners and Managed by BAKAAL split Occupied without overlap. No Account is the
 * vacant units that have never had an account (a part of Vacant).
 */
const TABS = {
  "": { label: "All", test: (u: Row) => u.isActive },
  VACANT: { label: "Vacant", test: (u: Row) => u.isActive && u.occupancy === "VACANT" },
  OCCUPIED: { label: "Occupied", test: (u: Row) => u.isActive && u.occupancy !== "VACANT" },
  RENTING: { label: "Renting", test: (u: Row) => u.isActive && (u.occupancy === "RENTED" || u.occupancy === "RENTED_OWNER_UNIT") },
  OWNER_HELD: { label: "Purchased Owners", test: (u: Row) => u.isActive && u.occupancy === "OWNER_HELD" },
  OWNER_MANAGED: { label: "Managed by BAKAAL", test: (u: Row) => u.isActive && u.occupancy === "OWNER_MANAGED" },
  NO_ACCOUNT: { label: "No Account", test: (u: Row) => u.isActive && u.occupancy === "VACANT" && !u.everAssigned },
  RETIRED: { label: "Retired", test: (u: Row) => !u.isActive },
} as const;
type Tab = keyof typeof TABS;
/** Tabs shown without a count (owner request, 2026-11-20); they filter exactly as the others. */
const UNCOUNTED: Tab[] = ["VACANT", "OCCUPIED", "NO_ACCOUNT", "RETIRED"];
/** Older links name an exact occupancy (e.g. from the dashboard): shown under the Renting tab, filtered exactly. */
const EXACT: Partial<Record<string, Tab>> = { RENTED: "RENTING", RENTED_OWNER_UNIT: "RENTING" };

type Row = Awaited<ReturnType<typeof listUnits>>[number];

export default async function UnitsPage({ searchParams }: PageProps<"/units">) {
  const actor = await requirePage("units.view");
  if (!(await findBuilding())) return <NoBuilding actor={actor} title="Units & Accounts" />;
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const asked = typeof sp.occupancy === "string" ? sp.occupancy : "";
  const tab: Tab = asked in TABS ? (asked as Tab) : (EXACT[asked] ?? "");
  const exact = EXACT[asked] ? (asked as Occupancy) : null;
  const canAccounts = can(actor.role, "accounts.view");
  const showRent = can(actor.role, "agreements.view");
  const showBalance = can(actor.role, "invoices.view");
  const [all, registration, accounts] = await Promise.all([listUnits(actor), unitRegistration(actor), canAccounts ? listParties(actor) : Promise.resolve(null)]);
  // The account a row stands for: the tenant of a let unit, otherwise the owner (both as in force today).
  const rows = all.map((u) => ({ ...u, occupant: u.tenant ?? u.owner }));
  // Outstanding: the account's balance as on the account register and the account page (partyBalances).
  const balances = showBalance ? await partyBalances([...new Set(rows.flatMap((u) => (u.occupant ? [u.occupant.id] : [])))]) : null;

  const needle = q.toLowerCase();
  const matches = (u: (typeof rows)[number]) => !needle || [u.unitNumber, u.unitType ?? "", u.tenant?.displayName ?? "", u.owner?.displayName ?? ""].some((x) => x.toLowerCase().includes(needle));
  const searched = rows.filter(matches);
  const inTab = (t: Tab) => searched.filter(TABS[t].test);
  const listed = inTab(tab).filter((u) => !exact || u.occupancy === exact);
  const { items: units, ...pg } = paginate(listed, sp.page);
  const tabHref = (t: Tab) => {
    const qs = new URLSearchParams(Object.entries({ occupancy: t, q }).filter(([, v]) => v));
    return `/units${qs.size ? `?${qs}` : ""}`;
  };

  // Summary: the units in use (retired ones are not counted), by today's occupancy, and the account register's count.
  const active = rows.filter((u) => u.isActive);
  const occupied = active.filter((u) => u.occupancy !== "VACANT").length;
  const capacityHint = registration?.configured ? `of ${registration.capacity} in the building${registration.remaining ? ` · ${registration.remaining} to register` : ""}` : "Building total not set";

  return (
    <>
      <PageHeader
        title="Units & Accounts"
        description="Manage building units, tenants, owners and occupancy from one place."
        actions={can(actor.role, "units.manage") ? <ButtonLink href="/units/new" icon={Plus}>Register Unit &amp; Account</ButtonLink> : null}
      />
      {registration && !registration.configured && (
        <div className="mb-4">
          <Notice>
            The building&apos;s total number of units has not been set, so the units still to register cannot be calculated.{" "}
            {can(actor.role, "settings.manage") ? <Link href="/settings" className="font-medium underline">Set it in Settings</Link> : "Ask a system administrator to set it in Settings"}.
          </Notice>
        </div>
      )}
      {registration?.configured && registration.overBy > 0 && (
        <div className="mb-4">
          <Notice>{`${registration.overBy} more unit(s) are registered than the building's total of ${registration.capacity}. Check the register for duplicate or mistaken units and retire them, or correct the total in Settings.`}</Notice>
        </div>
      )}
      <div className={`mb-5 grid grid-cols-2 gap-3 ${accounts ? "lg:grid-cols-4" : "lg:grid-cols-3"}`} data-units-summary>
        <Stat compact label="Total Units" value={active.length} icon={Building2} tone="blue" href="/units" hint={capacityHint} />
        <Stat compact label="Occupied Units" value={occupied} icon={CircleCheck} tone="green" href="/units?occupancy=OCCUPIED" />
        <Stat compact label="Vacant Units" value={active.length - occupied} icon={DoorOpen} tone="amber" href="/units?occupancy=VACANT" />
        {accounts && <Stat compact label="Registered Accounts" value={accounts.length} icon={Users} tone="slate" href="/accounts" />}
      </div>

      <Card>
        <div className="no-print mb-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <FilterPills label="Unit categories" items={(Object.keys(TABS) as Tab[]).map((t) => ({ href: tabHref(t), label: TABS[t].label, count: UNCOUNTED.includes(t) ? undefined : inTab(t).length, current: tab === t }))} />
          <form className="flex shrink-0 items-center gap-2" role="search">
            {tab && <input type="hidden" name="occupancy" value={tab} />}
            <label className="relative block">
              <span className="sr-only">Search units and accounts</span>
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input name="q" defaultValue={q} placeholder="Unit, type, tenant or owner" className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm shadow-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500 focus:outline-none sm:w-64" />
            </label>
            <button type="submit" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">Search</button>
          </form>
        </div>
        {(exact || tab === "NO_ACCOUNT" || canAccounts || can(actor.role, "agreements.view") || (q && tab !== "RETIRED" && inTab("RETIRED").length > 0)) && (
          <p className="no-print -mt-2 mb-3 flex flex-wrap gap-x-3 text-xs text-muted">
            {exact && <span>{`Showing ${OCCUPANCY_LABELS[exact].toLowerCase()} only.`} <Link href={tabHref("RENTING")} className="font-medium text-primary-600 hover:underline">Show all renting</Link></span>}
            {tab === "NO_ACCOUNT" && <span>Vacant units that have never had a tenant or owner.</span>}
            {q && tab !== "RETIRED" && inTab("RETIRED").length > 0 && (
              <Link href={tabHref("RETIRED")} className="font-medium text-primary-600 hover:underline">{`${inTab("RETIRED").length} retired unit(s) also match — show`}</Link>
            )}
            {canAccounts && <Link href="/accounts" className="font-medium text-primary-600 hover:underline">Account register (every account, including former and archived) →</Link>}
            {can(actor.role, "agreements.view") && <Link href="/move-outs" className="font-medium text-primary-600 hover:underline">Tenant move-outs →</Link>}
          </p>
        )}
        <Table
          dense
          head={["Unit", "Floor", "Unit Type", "Status", "Account / Occupant", ...(showRent ? ["Monthly Rent"] : []), ...(showBalance ? ["Outstanding"] : []), "Actions"]}
          alignRight={[...(showRent ? [5] : []), ...(showBalance ? [showRent ? 6 : 5] : [])]}
          empty={q || tab ? "No units match." : "No units yet. Register the building's units to get started."}
        >
          {units.map((u) => {
            const balance = u.occupant ? balances?.get(u.occupant.id) : undefined;
            return (
              <tr key={u.id} className={u.isActive ? "" : "opacity-60"}>
                <Td className={cell}>
                  <Link href={`/units/${u.id}`} className="font-medium whitespace-nowrap text-primary-600 hover:underline">{u.unitNumber}</Link>
                  {(actor.propertyId === null || u.block) && (
                    <span className="block text-xs text-muted" data-unit-property={u.property.code ?? ""}>
                      {[actor.propertyId === null ? (u.property.code ?? u.property.name) : null, u.block?.name].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </Td>
                <Td className={cell}>{u.floor ?? "—"}</Td>
                <Td className={cell}>{u.unitType ?? "—"}</Td>
                <Td className={cell}>
                  {u.isActive ? <StatusLink unit={u} target={statusTarget(actor, u)} /> : <Link href={`/units/${u.id}`} title="View retired unit" className="inline-flex rounded-full"><Badge tone="slate">Retired</Badge></Link>}
                  {/* Readiness after a move-out (separate from occupancy): shown while the unit is vacant. */}
                  {u.isActive && u.occupancy === "VACANT" && u.readiness && <span className={`block text-xs ${u.readiness === "READY" ? "text-emerald-700" : "text-amber-800"}`} data-unit-readiness={u.readiness}>{READINESS[u.readiness]}</span>}
                </Td>
                <Td className={`${cell} sm:whitespace-normal!`}>
                  {u.occupant ? (
                    <>
                      {canAccounts ? <Link href={`/accounts/${u.occupant.id}`} className="font-medium [overflow-wrap:anywhere] text-ink hover:underline">{u.occupant.displayName}</Link> : <span className="font-medium [overflow-wrap:anywhere] text-ink">{u.occupant.displayName}</span>}
                      <span className="block text-xs text-muted">{u.tenant ? (u.owner ? `Tenant · owner ${u.owner.displayName}` : "Tenant") : u.occupancy === "OWNER_MANAGED" ? "Owner · managed by BAKAAL" : "Owner"}</span>
                    </>
                  ) : (
                    <span className="text-muted">No account</span>
                  )}
                </Td>
                {showRent && <Td className={`${cell} text-right`}>{u.monthlyRent != null ? <Money cents={u.monthlyRent} /> : "—"}</Td>}
                {showBalance && (
                  <Td className={`${cell} text-right`}>
                    {balance ? <Link href={`/invoices?partyId=${u.occupant!.id}&period=all`} className={balance.outstanding > 0 ? "font-medium text-navy-900 hover:underline" : "text-muted hover:underline"}><Money cents={balance.outstanding} /></Link> : "—"}
                  </Td>
                )}
                <Td className={`${cell} w-px text-right`}><RowActions dots label={`Actions for unit ${u.unitNumber}`} items={unitActions(actor, u)} /></Td>
              </tr>
            );
          })}
        </Table>
        <Pagination {...pg} path="/units" query={queryWithoutPage(sp)} />
      </Card>
    </>
  );
}

/** Compact cells, centred vertically (the account cell has two lines). */
const cell = "align-middle! px-2!";

type UnitRow = { id: string; unitNumber: string; isActive: boolean; occupancy: Occupancy; tenant: { id: string; displayName?: string } | null; owner: { id: string } | null };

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

/**
 * A row's Actions: existing pages only. Units are never deleted (agreements, invoices and work orders refer
 * to them): a unit no longer used is retired (F54).
 */
function unitActions(actor: Actor, u: UnitRow & { occupant: { id: string } | null; moveOut: { agreementId: string; inProgressId: string | null } | null }): RowAction[] {
  const href = `/units/${u.id}`;
  const items: RowAction[] = [{ label: "View unit", href }];
  if (u.occupant && can(actor.role, "accounts.view")) items.push({ label: "View account", href: `/accounts/${u.occupant.id}` });
  if (u.isActive && u.occupancy === "VACANT" && can(actor.role, "accounts.manage") && can(actor.role, "agreements.manage")) items.push({ label: "Register account", href: `/accounts/new?unitId=${u.id}` });
  if (!u.isActive) items.push({ label: "View retirement record", href: `${href}#retirement` });
  if (can(actor.role, "units.manage")) {
    // Retiring and returning to use are reviewed, confirmed actions on the unit page (they open there).
    if (u.isActive) items.push({ label: "Edit unit", href: `${href}#edit` }, { label: "Retire unit", href: `${href}?retire=1` });
    else items.push({ label: "Return to use", href: `${href}?return=1` });
  }
  if (u.isActive && can(actor.role, "agreements.manage")) items.push({ label: "New agreement", href: `/agreements/new?unitId=${u.id}` });
  // Move-Out (2026-11-23): only for the tenant's rental agreement in force and still active. A move-out in
  // progress opens; otherwise one is started after a confirmation (the existing Initiate Move-Out, which checks
  // everything again and opens an existing one instead of creating a second).
  if (u.isActive && u.moveOut && can(actor.role, "agreements.manage")) {
    items.push(
      u.moveOut.inProgressId
        ? { label: "Move-Out", href: `/move-outs/${u.moveOut.inProgressId}` }
        : {
            label: "Move-Out",
            action: startMoveOutAction.bind(null, u.moveOut.agreementId),
            confirmTitle: "Start move-out?",
            confirm: `Start the move-out of ${u.tenant?.displayName ?? "the tenant"} from unit ${u.unitNumber}? Nothing changes on the agreement, account or invoices until the move-out is finalised.`,
            confirmLabel: "Start Move-Out",
          },
    );
  }
  items.push({ label: "Delete unit", unavailable: "Units are kept for their agreements, invoices and work orders. Retire a unit that is no longer used." });
  return items;
}
