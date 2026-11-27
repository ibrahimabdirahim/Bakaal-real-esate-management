"use server";

import { z } from "zod";
import { finish, parseForm, runAction, type ActionState } from "@/server/action";
import { type Actor } from "@/server/auth/actor";
import { archiveParty, createAccount, deleteParty, DuplicateAccountError, updateParty } from "@/server/services/property";
import { duplicateState, partySchema, readAccountForm, submittedValues } from "./account-input";

/** Runs a save; a duplicate becomes an error that names the matching accounts and keeps the entered values. */
async function saveParty(form: FormData, save: (actor: Actor) => Promise<unknown>, success?: string): Promise<ActionState> {
  const state = await runAction(async (actor) => {
    try {
      await save(actor);
    } catch (e) {
      if (!(e instanceof DuplicateAccountError)) throw e;
      return { ...duplicateState(e), values: submittedValues(form) };
    }
    return success;
  }, form);
  return state?.error ? { ...state, values: submittedValues(form) } : state;
}

/**
 * Add Account: one of three account types, with its agreements, approved charges and
 * documents, saved together in one transaction or not at all (see createAccount).
 */
export async function createPartyAction(_: ActionState, form: FormData): Promise<ActionState> {
  let id = "";
  let billed = "off";
  const state = await saveParty(form, async (actor) => {
    // Every section is checked before anything is reported, so all invalid fields are shown together.
    const read = readAccountForm(form, { withUnit: true });
    if (read.issues.length) throw new z.ZodError(read.issues);
    const input = read.input();
    const created = await createAccount(actor, input);
    id = created.party.id;
    billed = created.firstBilling ? String(created.firstBilling.invoices.length) : input.billNow ? "not-permitted" : "off";
  });
  if (!id) return state;
  finish(`/accounts/${id}?created=1&billing=${billed}`);
}

export async function updatePartyAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return saveParty(
    form,
    (actor) => updateParty(actor, id, parseForm(partySchema, form)),
    "Account details saved. This existing account was updated; no new account was created.",
  );
}

export async function deletePartyAction(id: string, _: ActionState): Promise<ActionState> {
  const state = await runAction(async (actor) => {
    await deleteParty(actor, id);
  });
  if (state?.error) return state;
  finish("/accounts?deleted=1");
}

export async function archivePartyAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const state = await runAction(async (actor) => {
    await archiveParty(actor, id, String(form.get("archiveReason") ?? ""));
  }, form);
  if (state?.error) return state;
  finish(`/accounts/${id}?archived=1`);
}
