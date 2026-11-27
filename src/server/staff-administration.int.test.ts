// Staff accounts are organization-wide (audit 2026-11-26, FSA-01). An administrator limited to one property
// cannot list, create, change or reset the password of staff accounts (resetting an organization-wide
// administrator's password would have let them escape that limit). Organization-wide administrators can.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import type { Actor } from "@/server/auth/actor";
import { createUser, listUsers, resetUserPassword, updateUser } from "@/server/services/admin";

assertTestDatabase();

let A = "";
let orgAdmin = "";
const limitedAdmin = (): Actor => ({ ...actor("ADMIN", "limited-admin"), propertyIds: [A], propertyId: A });
const orgWide = (propertyId: string | null): Actor => ({ ...actor("ADMIN", "org-admin-actor"), propertyIds: "ALL", propertyId });

beforeEach(async () => {
  await resetTestData();
  A = (await db.building.create({ data: { name: "Property A", code: "PA-01" } })).id;
  orgAdmin = (await db.user.create({ data: { email: "org.admin@test.local", name: "Org Admin", role: "ADMIN", passwordHash: "x", allProperties: true } })).id;
});

describe("staff accounts need organization-wide access (FSA-01)", () => {
  it("refuses a property-limited administrator, and changes nothing", async () => {
    const before = await db.user.findUniqueOrThrow({ where: { id: orgAdmin } });
    const ORG_ONLY = /Only administrators with access to every property can manage staff accounts/;
    await expect(listUsers(limitedAdmin())).rejects.toThrow(ORG_ONLY);
    await expect(createUser(limitedAdmin(), { email: "new@test.local", name: "New", role: "FINANCE" })).rejects.toThrow(ORG_ONLY);
    await expect(updateUser(limitedAdmin(), orgAdmin, { name: "Org Admin", role: "AUDITOR", isActive: false })).rejects.toThrow(ORG_ONLY);
    await expect(resetUserPassword(limitedAdmin(), orgAdmin)).rejects.toThrow(ORG_ONLY);
    const after = await db.user.findUniqueOrThrow({ where: { id: orgAdmin } });
    expect([after.passwordHash, after.role, after.isActive]).toEqual([before.passwordHash, before.role, before.isActive]);
    expect(await db.user.count({ where: { email: "new@test.local" } })).toBe(0);
  });

  it("allows an organization-wide administrator, in a property or in All properties (organization administration)", async () => {
    expect((await listUsers(orgWide(null))).map((u) => u.email)).toContain("org.admin@test.local");
    const created = await createUser(orgWide(A), { email: "clerk@test.local", name: "Clerk", role: "FINANCE" });
    expect(created).toBeTruthy();
    const clerk = await db.user.findUniqueOrThrow({ where: { email: "clerk@test.local" } });
    await updateUser(orgWide(null), clerk.id, { name: "Clerk Two", role: "FINANCE", isActive: true });
    await resetUserPassword(orgWide(null), clerk.id);
    expect((await db.user.findUniqueOrThrow({ where: { id: clerk.id } })).name).toBe("Clerk Two");
  });
});
