import { OtherPropertyNotice } from "@/components/other-property-notice";
import { notFound } from "next/navigation";
import { requirePage } from "@/server/auth/session";
import { can, ROLE_LABELS } from "@/server/auth/permissions";
import { hasOrganizationAccess } from "@/server/properties/access";
import { archiveChecks, getProperty, PROPERTY_STATUS_LABELS, PROPERTY_TYPE_LABELS, SUPPORTED_CURRENCIES, SUPPORTED_TIME_ZONES } from "@/server/services/properties";
import { db } from "@/server/db";
import { Badge, Card, DescriptionList, Notice, PageHeader, Table, Td } from "@/components/ui";
import { ActionForm, Select, SubmitButton, TextInput } from "@/components/forms";
import { PropertyForm } from "../property-form";
import { logoUrl, PropertyMark } from "@/components/property-mark";
import { LOGO_RECOMMENDED } from "@/server/properties/logo";
import { createBlockAction, setBlockActiveAction, setPropertyStatusAction, updatePropertyAction, updatePropertyLogoAction } from "../actions";
import { PropertyImageForm } from "../property-image-form";
import { formatDateTime } from "@/lib/dates";
import { Building2 } from "lucide-react";

export const metadata = { title: "Property" };

const STATUS_TONE = { ACTIVE: "green", INACTIVE: "amber", ARCHIVED: "slate" } as const;
const NEXT: Record<string, { value: string; label: string }[]> = {
  ACTIVE: [{ value: "INACTIVE", label: "Deactivate (no new agreements or billing runs)" }],
  INACTIVE: [{ value: "ACTIVE", label: "Activate" }, { value: "ARCHIVED", label: "Archive (read-only; nothing is deleted)" }],
  ARCHIVED: [{ value: "INACTIVE", label: "Restore to inactive" }],
};

export default async function PropertyPage({ params, searchParams }: PageProps<"/properties/[id]">) {
  const actor = await requirePage("settings.view");
  const { id } = await params;
  const sp = await searchParams;
  const data = await getProperty(actor, id);
  if (!data) notFound();
  const { property: p, currencyLocked, staffWithAccess } = data;
  // Administration happens in the property's own selected context (decision 2026-11-26): another property's
  // page (or "All properties") is read-only here, with a switch button; the server refuses edits anyway.
  const here = actor.propertyId === p.id;
  const manage = can(actor.role, "settings.manage") && here;
  const orgAdmin = manage && hasOrganizationAccess(actor);
  const checks = p.status === "INACTIVE" ? await archiveChecks(p.id) : [];
  const managers = (await db.user.findMany({ where: { isActive: true, role: { in: ["ADMIN", "MANAGER"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } })).map((u) => ({ value: u.id, label: u.name }));
  const manager = managers.find((m) => m.value === p.managerUserId)?.label;
  return (
    <>
      <PageHeader icon={Building2} title={`${p.code ? `${p.code} · ` : ""}${p.name}`} description={`${PROPERTY_TYPE_LABELS[p.type]}${p.city ? ` · ${p.city}` : ""} · ${p.currency} · ${p.timezone}`} back={{ href: "/properties", label: "Properties" }} />
      <OtherPropertyNotice actor={actor} propertyId={p.id} path={`/properties/${p.id}`} what="property administration page" />
      {sp.created ? <Notice tone="green">Property registered. It is inactive until you activate it below.</Notice> : null}
      {sp.logo === "failed" ? <Notice tone="amber">The property was registered, but its image could not be stored. Add it again below.</Notice> : null}
      <div className="mb-6 flex items-center gap-4 rounded-xl border border-line bg-white p-4" data-property-identity={p.code ?? p.id}>
        <PropertyMark property={p} size="lg" />
        <div className="min-w-0">
          <p className="text-lg font-semibold text-ink">{p.name}</p>
          <p className="text-sm text-muted">{[p.code, [p.address, p.city, p.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || "No address yet"}</p>
          {(p.contactPhone || p.contactEmail) && <p className="text-xs text-muted">{[p.contactPhone, p.contactEmail].filter(Boolean).join(" · ")}</p>}
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Details" className="lg:col-span-2">
          {manage && p.status !== "ARCHIVED" ? (
            <PropertyForm
              action={updatePropertyAction.bind(null, p.id)}
              defaults={p}
              managers={managers}
              currencies={SUPPORTED_CURRENCIES}
              timeZones={SUPPORTED_TIME_ZONES}
              codeLocked={!!p.code}
              currencyLocked={currencyLocked}
              submitLabel="Save property"
              logoRecommended={LOGO_RECOMMENDED}
              withLogo={false}
            />
          ) : (
            <DescriptionList
              items={[
                ["Code", p.code ?? "—"],
                ["Address", p.address],
                ["City / country", [p.city, p.country].filter(Boolean).join(", ") || "—"],
                ["Manager", manager ?? "—"],
                ["Contact", [p.contactPhone, p.contactEmail].filter(Boolean).join(" · ") || "—"],
                ["Total units", p.totalUnits ?? "Not set"],
              ]}
            />
          )}
        </Card>
        <Card title="Status">
          <p>
            <Badge tone={STATUS_TONE[p.status]}>{PROPERTY_STATUS_LABELS[p.status]}</Badge>
          </p>
          {p.statusReason && <p className="mt-2 text-sm text-muted">{p.statusReason}{p.statusChangedAt ? ` · ${formatDateTime(p.statusChangedAt)}` : ""}</p>}
          <p className="mt-3 text-xs text-muted">Active: operating. Inactive: units, accounts and staff can be prepared and payments recorded; no new agreements or billing runs. Archived: read-only, kept for history.</p>
          {p.status === "INACTIVE" && (
            <ul className="mt-3 space-y-1 text-sm" data-archive-checks>
              {checks.map((c) => (
                <li key={c.label} className={c.count ? "text-red-700" : "text-emerald-700"}>
                  {c.count ? "✕" : "✓"} {c.label}{c.count ? ` (${c.count})` : ""}
                </li>
              ))}
            </ul>
          )}
          {orgAdmin && (
            <ActionForm action={setPropertyStatusAction.bind(null, p.id)} className="mt-4 space-y-3">
              <Select label="Change to" name="status" required options={NEXT[p.status]} />
              <TextInput label="Reason" name="reason" required placeholder="Why the status changes" />
              <SubmitButton variant="secondary">Change status</SubmitButton>
            </ActionForm>
          )}
        </Card>
      </div>

      <Card title="Profile image" description="Shown in the top bar, the property switcher, the dashboard and on this property's invoices, receipts, statements and reports." className="mt-6">
        {manage && p.status !== "ARCHIVED" ? (
          // Keyed by the image's checksum: after a save the picker starts afresh with the new image as current.
          <PropertyImageForm key={p.logoSha256 ?? "none"} action={updatePropertyLogoAction.bind(null, p.id)} currentUrl={logoUrl(p)} name={p.name} recommended={LOGO_RECOMMENDED} />
        ) : (
          <div className="flex items-center gap-3">
            <PropertyMark property={p} size="lg" />
            <p className="text-sm text-muted">{p.logoSha256 ? "Current image." : "No image: the property's initials are shown."}</p>
          </div>
        )}
      </Card>

      <Card title="Blocks" description="Optional groupings of units (a block, tower or section). Unit numbers stay unique within the property." className="mt-6">
        <Table head={["Block", "Units", "In use", ""]} empty="No blocks: units belong to the property directly.">
          {p.blocks.map((b) => (
            <tr key={b.id}>
              <Td>{b.name}</Td>
              <Td>{b._count.units}</Td>
              <Td>{b.isActive ? <Badge tone="green">In use</Badge> : <Badge>Out of use</Badge>}</Td>
              <Td>
                {here && can(actor.role, "units.manage") && p.status !== "ARCHIVED" && (
                  <ActionForm action={setBlockActiveAction.bind(null, b.id, !b.isActive)} className="">
                    <SubmitButton variant="secondary">{b.isActive ? "Take out of use" : "Return to use"}</SubmitButton>
                  </ActionForm>
                )}
              </Td>
            </tr>
          ))}
        </Table>
        {here && can(actor.role, "units.manage") && p.status !== "ARCHIVED" && (
          <ActionForm action={createBlockAction.bind(null, p.id)} className="mt-4 flex flex-wrap items-end gap-3">
            <TextInput label="New block" name="name" required placeholder="e.g. Block A" />
            <SubmitButton>Add block</SubmitButton>
          </ActionForm>
        )}
      </Card>

      <Card title="Staff with access" description="Staff who may work in this property: organization-wide staff and those granted it. Change access under User Management." className="mt-6" padded={false}>
        <Table head={["Name", "E-mail", "Role", "Access"]} empty="Nobody has access yet.">
          {staffWithAccess.map((u) => (
            <tr key={u.id}>
              <Td>{u.name}</Td>
              <Td>{u.email}</Td>
              <Td>{ROLE_LABELS[u.role]}</Td>
              <Td>{u.allProperties ? <Badge tone="blue">All properties</Badge> : <Badge tone="green">Assigned</Badge>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
