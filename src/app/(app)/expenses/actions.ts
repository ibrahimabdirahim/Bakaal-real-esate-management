"use server";

import { z } from "zod";
import { finish, parseForm, runAction, type ActionState } from "@/server/action";
import { approvedReturn } from "@/lib/approval";
import { createExpense, decideExpense, deleteDraftExpense, EXPENSE_CATEGORIES, markExpensePaid, updateDraftExpense } from "@/server/services/operations";
import { BusinessError } from "@/server/auth/actor";
import { tryCents } from "@/lib/money";
import { isoDate, money, optionalIsoDate, optionalText, requiredText } from "@/server/validation";

const expenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES, { message: "Choose a category." }),
  payee: requiredText("Payee", 150),
  description: requiredText("Description", 500),
  amount: money("Amount"),
  servicePeriodStart: optionalIsoDate("Service period start"),
  servicePeriodEnd: optionalIsoDate("Service period end"),
  costCentre: optionalText(60),
  evidenceNote: optionalText(1000),
  workOrderId: optionalText(40),
  staffMemberId: optionalText(40),
});

/** An organization expense (D10) and its optional per-property shares, from fields named share_<propertyId>. */
function organizationFields(form: FormData) {
  if (form.get("organization") !== "1") return {};
  const allocations: { propertyId: string; amount: number }[] = [];
  for (const [key, raw] of form.entries()) {
    if (!key.startsWith("share_") || String(raw).trim() === "") continue;
    const amount = tryCents(String(raw));
    if (amount == null) throw new BusinessError("Enter each property's share as an amount, e.g. 1500.00.");
    if (amount !== 0) allocations.push({ propertyId: key.slice("share_".length), amount });
  }
  return { organization: true, allocations };
}

export async function createExpenseAction(_: ActionState, form: FormData): Promise<ActionState> {
  let id = "";
  const state = await runAction(async (actor) => {
    id = (await createExpense(actor, { ...parseForm(expenseSchema, form), ...organizationFields(form) }, form.get("intent") === "submit", { documentIds: form.getAll("documentIds").map(String) })).id;
  }, form);
  if (state?.error) return state;
  finish(`/expenses/${id}`);
}

export async function updateExpenseAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    const submit = form.get("intent") === "submit";
    await updateDraftExpense(actor, id, parseForm(expenseSchema, form), submit);
    return submit ? "Expense submitted for approval." : "Draft saved.";
  }, form);
}

/** Approves a submitted expense after the one confirmation (F61), then returns to the page it came from. */
export async function approveExpenseAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const state = await runAction(async (actor) => {
    await decideExpense(actor, id, "APPROVED", null);
  }, form);
  if (state?.error) return state;
  finish(approvedReturn(form.get("returnTo"), "/expenses"));
}

/** Rejects a submitted expense; a reason is required (it is kept as the decision reason). */
export async function rejectExpenseAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    await decideExpense(actor, id, "REJECTED", String(form.get("reason") ?? "").trim() || null);
    return "Expense rejected.";
  }, form);
}

export async function payExpenseAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    const { method, reference, paidDate } = parseForm(
      z.object({ method: z.enum(["MPESA", "BANK", "CASH"], { message: "Choose a method." }), reference: requiredText("Reference", 80), paidDate: isoDate("Payment date") }),
      form,
    );
    await markExpensePaid(actor, id, method, reference, { paidDate, documentIds: form.getAll("documentIds").map(String) });
    return "Expense marked as paid.";
  }, form);
}

export async function deleteDraftExpenseAction(id: string, _: ActionState): Promise<ActionState> {
  const state = await runAction(async (actor) => {
    await deleteDraftExpense(actor, id);
  });
  if (state?.error) return state;
  finish("/expenses?deleted=1");
}
