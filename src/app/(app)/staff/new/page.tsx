import { NoBuilding } from "@/components/no-building";
import { WorkingPropertyBanner } from "@/components/working-property-banner";
import { requirePage } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { Card, PageHeader } from "@/components/ui";
import { StaffForm } from "../staff-form";
import { createStaffAction } from "../actions";
import { UserCog } from "lucide-react";

export const metadata = { title: "Add staff member" };

export default async function NewStaffPage() {
  const actor = await requirePage("staff.manage");
  // "All properties" is read-only: choose the property first (decision 2026-11-26).
  if (actor.propertyId === null) return <NoBuilding actor={actor} title="Add staff member" path="/staff/new" back={{ href: "/staff", label: "Staff" }} />;
  return (
    <>
      <PageHeader icon={UserCog} title="Add staff member" back={{ href: "/staff", label: "Staff" }} />
      <WorkingPropertyBanner actor={actor} />
      <Card>
        <StaffForm action={createStaffAction} canSalary={can(actor.role, "salary.manage")} />
      </Card>
    </>
  );
}
