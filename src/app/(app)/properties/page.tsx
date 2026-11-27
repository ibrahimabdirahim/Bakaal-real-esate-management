import Link from "next/link";
import { requirePage } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { hasOrganizationAccess } from "@/server/properties/access";
import { listProperties, PROPERTY_TYPE_LABELS, SUPPORTED_CURRENCIES, SUPPORTED_TIME_ZONES } from "@/server/services/properties";
import { db } from "@/server/db";
import { Badge, Card, Notice, PageHeader, Table, Td } from "@/components/ui";
import { PropertyForm } from "./property-form";
import { PropertyMark } from "@/components/property-mark";
import { LOGO_RECOMMENDED } from "@/server/properties/logo";
import { createPropertyAction } from "./actions";
import { Building2 } from "lucide-react";

export const metadata = { title: "Properties" };

const STATUS_TONE = { ACTIVE: "green", INACTIVE: "amber", ARCHIVED: "slate" } as const;

export default async function PropertiesPage({ searchParams }: PageProps<"/properties">) {
  const actor = await requirePage("settings.view");
  const sp = await searchParams;
  const properties = await listProperties(actor);
  const canCreate = can(actor.role, "settings.manage") && hasOrganizationAccess(actor);
  const managers = canCreate ? (await db.user.findMany({ where: { isActive: true, role: { in: ["ADMIN", "MANAGER"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } })).map((u) => ({ value: u.id, label: u.name })) : [];
  return (
    <>
      <PageHeader icon={Building2} title="Properties" description="The properties you may work in. Each property has its own units, accounts' agreements, billing, payments, expenses, maintenance and staff." />
      <Card padded={false}>
        <Table head={["Code", "Property", "Type", "City", "Units", "Blocks", "Open work orders", "Currency", "Status"]} empty="No property is available to you.">
          {properties.map((p) => (
            <tr key={p.id} data-property-row={p.code ?? p.id}>
              <Td><Link href={`/properties/${p.id}`} className="font-medium text-primary-700 hover:underline">{p.code ?? "—"}</Link></Td>
              <Td>
                <Link href={`/properties/${p.id}`} className="flex items-center gap-2.5 hover:underline">
                  <PropertyMark property={p} size="sm" />
                  <span>{p.name}</span>
                </Link>
              </Td>
              <Td>{PROPERTY_TYPE_LABELS[p.type]}</Td>
              <Td>{p.city ?? "—"}</Td>
              <Td>{p.units}{p.retiredUnits ? <span className="text-xs text-muted"> (+{p.retiredUnits} retired)</span> : null}</Td>
              <Td>{p.blocks || "—"}</Td>
              <Td>{p.openWorkOrders}</Td>
              <Td>{p.currency}</Td>
              <Td><Badge tone={STATUS_TONE[p.status]}>{p.status.toLowerCase()}</Badge></Td>
            </tr>
          ))}
        </Table>
      </Card>
      {canCreate ? (
        <Card title="Register a property" className="mt-6" id="new">
          {sp.created ? <Notice tone="green">Property registered.</Notice> : null}
          <p className="mb-4 text-sm text-muted">
            A new property starts <b>inactive</b>: add its blocks, units, accounts and staff access, then activate it to allow agreements and billing. Nobody else is given access automatically.
          </p>
          <PropertyForm action={createPropertyAction} managers={managers} currencies={SUPPORTED_CURRENCIES} timeZones={SUPPORTED_TIME_ZONES} submitLabel="Register property" logoRecommended={LOGO_RECOMMENDED} />
        </Card>
      ) : (
        <p className="mt-4 text-sm text-muted">Only administrators with access to every property can register properties.</p>
      )}
    </>
  );
}
