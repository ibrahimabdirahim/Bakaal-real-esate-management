import { NoBuilding } from "@/components/no-building";
import { WorkingPropertyBanner } from "@/components/working-property-banner";
import { requirePage } from "@/server/auth/session";
import { propertyWhere } from "@/server/properties/access";
import { db } from "@/server/db";
import { Card, PageHeader } from "@/components/ui";
import { WorkOrderForm } from "./work-order-form";
import { Wrench } from "lucide-react";

export const metadata = { title: "New work order" };

export default async function NewWorkOrderPage({ searchParams }: PageProps<"/maintenance/new">) {
  const actor = await requirePage("workorders.manage");
  // "All properties" is read-only: choose the property first (decision 2026-11-26).
  if (actor.propertyId === null) return <NoBuilding actor={actor} title="New work order" path="/maintenance/new" back={{ href: "/maintenance", label: "Maintenance" }} />;
  const sp = await searchParams;
  const units = await db.unit.findMany({ where: propertyWhere(actor), select: { id: true, unitNumber: true } });
  units.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
  return (
    <>
      <PageHeader icon={Wrench} title="New work order" back={{ href: "/maintenance", label: "Maintenance" }} />
      <WorkingPropertyBanner actor={actor} />
      <Card>
        <WorkOrderForm units={units.map((u) => ({ value: u.id, label: u.unitNumber }))} unitId={typeof sp.unitId === "string" ? sp.unitId : ""} />
      </Card>
    </>
  );
}
