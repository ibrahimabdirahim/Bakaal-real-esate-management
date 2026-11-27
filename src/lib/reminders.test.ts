import { describe, expect, it } from "vitest";
import { groupReminders, reminderSignature } from "./reminders";

describe("payment reminders per property", () => {
  const props = new Map([
    ["A", { id: "A", code: "BKL-01", name: "Bakaal Tower" }],
    ["B", { id: "B", code: "22426272", name: "tayo plaza" }],
  ]);
  const inv = (party: string, propertyId: string, number: string) => ({ party: { id: party, displayName: party }, propertyId, number });

  it("gives an account owing in two properties two reminders, each with its own invoices and signature", () => {
    const groups = groupReminders([inv("Ann", "A", "INV-1"), inv("Ann", "B", "INV-2"), inv("Ann", "A", "INV-3"), inv("Bob", "B", "INV-4")], props);
    expect(groups.map((g) => [g.name, g.property?.code, g.invoices.map((i) => i.number)])).toEqual([
      ["Ann", "BKL-01", ["INV-1", "INV-3"]],
      ["Ann", "22426272", ["INV-2"]],
      ["Bob", "22426272", ["INV-4"]],
    ]);
    expect(groups.map((g) => reminderSignature(g.property))).toEqual(["Bakaal Tower", "tayo plaza", "tayo plaza"]);
  });
  it("never signs with another property's name; the company name only when the property is unknown", () => {
    expect(reminderSignature(undefined)).toBe("Bakaal Real Estate Management");
  });
});
