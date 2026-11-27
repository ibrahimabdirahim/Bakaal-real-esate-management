"use server";

import { z } from "zod";
import { finish, parseForm, runAction, type ActionState } from "@/server/action";
import { createUnitType, DuplicateAccountError, registerUnit, retireUnit, returnUnitToUse, updateUnit, type UnitInput } from "@/server/services/property";
import { duplicateState, readAccountForm, submittedValues as accountValues } from "../accounts/account-input";
import { optionalText, requiredText } from "@/server/validation";

const unitSchema = z.object({
  unitNumber: requiredText("Unit ID/Name", 30),
  floor: optionalText(30),
  unitType: optionalText(60),
  notes: optionalText(),
});

/** Register Unit & Account: the unit's fields (its notes are named unitNotes: the account has notes of its own). */
const registerUnitSchema = z.object({
  unitNumber: requiredText("Unit ID/Name", 30),
  floor: optionalText(30),
  unitType: optionalText(60),
  unitNotes: optionalText(),
});
const REGISTER_FIELDS = ["registrationType", "unitNumber", "floor", "unitType", "unitNotes", "blockId"] as const;

/**
 * Register Unit & Account. "Review & Continue" (step=review) carries out the whole registration and
 * rolls it back, so the review shows only what will really save; "Confirm Registration"
 * (step=confirm) saves the unit and, unless Unit Only, its account and agreements in one transaction.
 * Every check is done here on the server, whatever the page sent.
 */
export async function registerUnitAction(_: ActionState, form: FormData): Promise<ActionState> {
  const confirm = form.get("step") === "confirm";
  const withAccount = form.get("registrationType") !== "UNIT_ONLY";
  const values = () => ({ ...(withAccount ? accountValues(form) : {}), ...Object.fromEntries(REGISTER_FIELDS.map((k) => [k, String(form.get(k) ?? "")])) });
  let target = "";
  const state = await runAction(async (actor) => {
    // Unit and account fields are checked together, so every invalid field is shown at once.
    const issues: z.core.$ZodIssue[] = [];
    let unit: UnitInput | undefined;
    try {
      const u = parseForm(registerUnitSchema, form);
      // A block of the selected property (checked on the server: same property, in use).
      unit = { unitNumber: u.unitNumber, floor: u.floor, unitType: u.unitType, notes: u.unitNotes, blockId: String(form.get("blockId") ?? "") || null };
    } catch (e) {
      if (!(e instanceof z.ZodError)) throw e;
      issues.push(...e.issues);
    }
    const read = withAccount ? readAccountForm(form, { withUnit: false }) : null;
    if (read) issues.push(...read.issues);
    if (issues.length) throw new z.ZodError(issues);
    try {
      const done = await registerUnit(actor, unit!, read ? read.input() : null, { checkOnly: !confirm });
      if (done.checked) return { reviewed: { notes: done.flags } };
      const billed = done.account?.firstBilling ? String(done.account.firstBilling.invoices.length) : read?.input().billNow ? "not-permitted" : "off";
      target = done.account ? `/accounts/${done.account.party.id}?created=1&billing=${billed}` : `/units/${done.unit.id}?created=1`;
    } catch (e) {
      if (e instanceof DuplicateAccountError) return duplicateState(e);
      throw e;
    }
  }, form);
  if (target) finish(target);
  return state ? { ...state, values: values() } : state;
}

/** The typed values, returned with a refused save so the form shows them again. */
function submittedValues(form: FormData) {
  return Object.fromEntries(["unitNumber", "floor", "unitType", "notes", "blockId"].map((k) => [k, String(form.get(k) ?? "")]));
}

export async function updateUnitAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const state = await runAction(async (actor) => {
    const input = parseForm(unitSchema, form);
    // The block field is present only when the property has blocks: absent = unchanged.
    const blockId = form.has("blockId") ? String(form.get("blockId") ?? "") || null : undefined;
    await updateUnit(actor, id, { ...input, blockId });
    return "Unit updated.";
  }, form);
  return state?.error ? { ...state, values: submittedValues(form) } : state;
}

/**
 * "+ Add Unit Type" (2026-11-20): adds a unit type from the unit forms without leaving them. Checked on
 * the server (permission, name, duplicates); returns the stored name, or why it was refused.
 */
export async function createUnitTypeAction(name: string, description: string): Promise<{ name?: string; error?: string }> {
  const state = await runAction(async (actor) => (await createUnitType(actor, { name: String(name ?? ""), description: String(description ?? "") || null })).name);
  return state?.error ? { error: state.error } : { name: state?.success };
}

/** Retire Unit (2026-11-20): reason required (a description for Other), optional notes; checked again on the server. */
export async function retireUnitAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const text = (k: string) => String(form.get(k) ?? "").trim() || null;
  const state = await runAction(async (actor) => {
    await retireUnit(actor, id, { reason: String(form.get("reason") ?? ""), otherReason: text("otherReason"), notes: text("notes") });
  }, form);
  if (state?.error) return { ...state, values: { reason: String(form.get("reason") ?? ""), otherReason: text("otherReason") ?? "", notes: text("notes") ?? "" } };
  finish(`/units/${id}?retired=1`);
}

/** Return to use: a separate, confirmed action for a retired unit. */
export async function returnUnitToUseAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const state = await runAction(async (actor) => {
    await returnUnitToUse(actor, id, String(form.get("reason") ?? "").trim() || null);
  }, form);
  if (state?.error) return state;
  finish(`/units/${id}?returned=1`);
}
