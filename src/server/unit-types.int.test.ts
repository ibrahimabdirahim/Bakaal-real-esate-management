// Unit types added by staff (2026-11-20): saved once, offered after the built-in list, usable wherever a
// unit's type is saved; duplicates (ignoring case and spacing) refused by the application and the database.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { actor, assertTestDatabase, resetTestData } from "@/server/testing";
import { createUnit, createUnitType, registerUnit, unitTypeOptions, updateUnit } from "@/server/services/property";
import { UNIT_TYPES } from "@/lib/unit-types";

assertTestDatabase();

const admin = actor("ADMIN");
const manager = actor("MANAGER");
const unit = (unitNumber: string, unitType: string | null) => ({ unitNumber, floor: null, unitType, notes: null });

beforeEach(async () => {
  await resetTestData();
  await db.building.create({ data: { name: "Types Building" } });
});

describe("adding a unit type", () => {
  it("saves it (trimmed), offers it after the built-in types, and records who added it", async () => {
    const t = await createUnitType(manager, { name: "  Studio  ", description: " Single room with kitchenette " });
    expect([t.name, t.key, t.description, t.createdById]).toEqual(["Studio", "studio", "Single room with kitchenette", manager.id]);
    await createUnitType(admin, { name: "Pent   house", description: null });
    expect(await unitTypeOptions()).toEqual([...UNIT_TYPES, "Studio", "Pent house"]);
    expect(await db.auditEvent.count({ where: { action: "unit_type.create", entityId: t.id } })).toBe(1);
  });

  it("can then be used wherever a unit's type is saved: Add unit, Register Unit & Account and Edit unit", async () => {
    await createUnitType(manager, { name: "Duplex", description: null });
    expect((await createUnit(manager, unit("D1", "Duplex"))).unitType).toBe("Duplex");
    expect((await registerUnit(manager, unit("D2", "Duplex"), null)).unit?.unitType).toBe("Duplex");
    const u = await createUnit(manager, unit("D3", "Shop"));
    expect((await updateUnit(manager, u.id, { ...unit("D3", "Duplex") })).unitType).toBe("Duplex");
    // A type nobody added is still refused.
    await expect(createUnit(manager, unit("D4", "Castle"))).rejects.toThrow(/must be one of/);
  });

  it("refuses a duplicate of a built-in or an added type, ignoring case and spacing", async () => {
    await expect(createUnitType(manager, { name: "store", description: null })).rejects.toThrow(/“Store” is already a unit type/);
    await expect(createUnitType(manager, { name: " 2   BEDROOM ", description: null })).rejects.toThrow(/“2 Bedroom” is already a unit type/);
    await createUnitType(manager, { name: "Studio", description: null });
    await expect(createUnitType(admin, { name: "STUDIO", description: null })).rejects.toThrow(/“Studio” is already a unit type/);
    expect(await db.unitType.count()).toBe(1);
  });

  it("two people adding the same type at once: exactly one is saved", async () => {
    const results = await Promise.allSettled([createUnitType(manager, { name: "Bedsitter", description: null }), createUnitType(admin, { name: "bedsitter", description: null }), createUnitType(manager, { name: "BEDSITTER ", description: null })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results.filter((x) => x.status === "rejected")) expect(String((r as PromiseRejectedResult).reason)).toMatch(/already a unit type/);
    expect(await db.unitType.count()).toBe(1);
  });

  it("refuses an empty, over-long or unsafe name, and an over-long description", async () => {
    await expect(createUnitType(manager, { name: "   ", description: null })).rejects.toThrow(/Enter the unit type name/);
    await expect(createUnitType(manager, { name: "x".repeat(41), description: null })).rejects.toThrow(/40 characters/);
    await expect(createUnitType(manager, { name: "<img src=x>", description: null })).rejects.toThrow(/letters, numbers/);
    await expect(createUnitType(manager, { name: "Loft", description: "d".repeat(201) })).rejects.toThrow(/200 characters/);
    expect(await db.unitType.count()).toBe(0);
  });

  it("the database itself refuses an untrimmed name, a key that does not match the name, and a duplicate key", async () => {
    await expect(db.unitType.create({ data: { name: " Loft", key: "loft" } })).rejects.toThrow();
    await expect(db.unitType.create({ data: { name: "Loft", key: "something-else" } })).rejects.toThrow();
    await db.unitType.create({ data: { name: "Loft", key: "loft" } });
    await expect(db.unitType.create({ data: { name: "LOFT", key: "loft" } })).rejects.toThrow();
    expect(await db.unitType.count()).toBe(1);
  });
});

describe("permissions and existing data", () => {
  it("only staff who may manage units can add a type", async () => {
    for (const role of ["FINANCE", "OPERATIONS", "AUDITOR"] as const) await expect(createUnitType(actor(role), { name: `Type ${role}`, description: null })).rejects.toThrow(/permission/);
    expect(await db.unitType.count()).toBe(0);
    await createUnitType(manager, { name: "Studio", description: null });
    await createUnitType(admin, { name: "Duplex", description: null });
    expect(await db.unitType.count()).toBe(2);
  });

  it("existing units keep their types, including one saved before the list existed", async () => {
    const shop = await createUnit(manager, unit("E1", "Shop"));
    const old = await db.unit.create({ data: { buildingId: (await db.building.findFirstOrThrow()).id, unitNumber: "E2", unitType: "Maisonette" } });
    await createUnitType(manager, { name: "Studio", description: null });
    expect((await db.unit.findUniqueOrThrow({ where: { id: shop.id } })).unitType).toBe("Shop");
    expect((await updateUnit(manager, old.id, { ...unit("E2", "Maisonette") })).unitType).toBe("Maisonette"); // kept unchanged
    await expect(updateUnit(manager, old.id, { ...unit("E2", "Castle") })).rejects.toThrow(/must be one of/);
  });
});
