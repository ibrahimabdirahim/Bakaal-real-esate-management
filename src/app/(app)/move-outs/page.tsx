import Link from "next/link";
import { DoorOpen } from "lucide-react";
import { requirePage } from "@/server/auth/session";
import { listMoveOuts } from "@/server/services/move-out";
import { Badge, Card, EmptyState, FilterPills, PageHeader, Table, Td } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { READINESS, cancelReasonText, reasonText } from "@/lib/move-out";

export const metadata = { title: "Tenant move-outs" };

/** Every tenant move-out (2026-11-20): started from a rental agreement, kept after it is finalised. */
export default async function MoveOutsPage({ searchParams }: PageProps<"/move-outs">) {
  const actor = await requirePage("agreements.view");
  const sp = await searchParams;
  const status = sp.status === "IN_PROGRESS" || sp.status === "COMPLETED" || sp.status === "CANCELLED" ? sp.status : undefined;
  const rows = await listMoveOuts(actor, status);
  return (
    <>
      <PageHeader title="Tenant move-outs" description="Started from a tenant's rental agreement (Initiate Move-Out). Finalised move-outs are kept with their inspection, handover, readings and documents." back={{ href: "/units", label: "Units & Accounts" }} />
      <Card>
        <FilterPills
          label="Move-out status"
          items={[
            { href: "/move-outs", label: "All", current: !status },
            { href: "/move-outs?status=IN_PROGRESS", label: "In progress", current: status === "IN_PROGRESS" },
            { href: "/move-outs?status=COMPLETED", label: "Completed", current: status === "COMPLETED" },
            { href: "/move-outs?status=CANCELLED", label: "Cancelled", current: status === "CANCELLED" },
          ]}
        />
        <Table
          head={["Tenant", "Unit", "Status", "Expected", "Moved out", "Reason", "Unit readiness"]}
          emptyContent={<EmptyState icon={DoorOpen}>No move-outs{status ? " with this status" : ""}. Start one from a tenant&apos;s rental agreement.</EmptyState>}
        >
          {rows.map((m) => (
            <tr key={m.id}>
              <Td><Link href={`/move-outs/${m.id}`} className="font-medium text-primary-600 hover:underline">{m.party.displayName}</Link></Td>
              <Td><Link href={`/units/${m.unit.id}`} className="hover:underline">{m.unit.unitNumber}</Link></Td>
              <Td>{m.status === "COMPLETED" ? <Badge tone="green">Completed</Badge> : m.status === "CANCELLED" ? <Badge tone="slate">Cancelled</Badge> : <Badge tone="blue">In progress</Badge>}</Td>
              <Td>{formatDate(m.expectedDate)}</Td>
              <Td>{formatDate(m.actualDate)}</Td>
              <Td wrap>{m.status === "CANCELLED" ? `Cancelled: ${cancelReasonText(m.cancelReason, m.cancelReasonOther) ?? "—"}` : (reasonText(m.reason, m.reasonOther) ?? "—")}</Td>
              <Td>{m.unit.readiness ? READINESS[m.unit.readiness] : "—"}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
