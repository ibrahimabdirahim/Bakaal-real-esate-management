import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError, type z } from "zod";
import { BusinessError, PermissionError, PropertyAccessError, type Actor } from "@/server/auth/actor";
import { errorFields, log } from "@/server/log";
import { getActor } from "@/server/auth/session";
import { describeDbError } from "@/server/services/common";
import { formToObject } from "@/server/validation";
import { claimSubmission, DUPLICATE, isRedirect, settleSubmission, staleContext } from "@/server/form-guard";

export type ActionState =
  | {
      error?: string;
      fieldErrors?: Record<string, string>;
      success?: string;
      /** One-time values to show the user, e.g. a temporary password. */
      reveal?: { label: string; value: string };
      /** Existing records that already use the submitted details (the save was refused). */
      duplicates?: { id: string; displayName: string; archived: boolean; reasons: string[] }[];
      /** The submitted values, shown again so the user does not have to retype them. */
      values?: Record<string, string>;
      /** A check-only submission passed every check without saving (e.g. Register Unit & Account's review step), with notes for review. */
      reviewed?: { notes: string[] };
    }
  | undefined;

export function parseForm<T extends z.ZodType>(schema: T, form: FormData): z.output<T> {
  return schema.parse(formToObject(form));
}

/** Clears cached pages and navigates; use after a successful change. */
export function finish(path: string): never {
  revalidatePath("/", "layout");
  redirect(path);
}

/**
 * Runs a server action for a signed-in user and converts expected failures into form
 * state. Permission checks happen again inside every service function.
 */
export async function runAction(fn: (actor: Actor) => Promise<ActionState | string | void>, form?: FormData): Promise<ActionState> {
  let token: string | null = null;
  try {
    const actor = await getActor();
    if (!actor) return { error: "Your session has ended. Please sign in again." };
    if (form) {
      const stale = staleContext(actor, form);
      if (stale) return { error: stale };
      token = claimSubmission(actor, form);
      if (token === DUPLICATE) {
        token = null;
        return { error: "This form was already submitted and saved. It was not saved a second time." };
      }
    }
    const result = await fn(actor);
    revalidatePath("/", "layout");
    const state: ActionState = typeof result === "string" ? { success: result } : (result ?? { success: "Saved." });
    if (token) settleSubmission(token, !state?.error);
    token = null;
    return state;
  } catch (e) {
    // A redirect after a successful save (finish) counts as saved; any other failure frees the token for a retry.
    if (token) settleSubmission(token, isRedirect(e));
    unstable_rethrow(e);
    if (e instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of e.issues) {
        const key = String(issue.path[0] ?? "form");
        fieldErrors[key] ??= issue.message;
      }
      return { error: "Please correct the highlighted fields.", fieldErrors };
    }
    if (e instanceof BusinessError || e instanceof PermissionError || e instanceof PropertyAccessError) return { error: e.message };
    const known = describeDbError(e);
    if (known) return { error: known };
    log("error", "Unexpected action error", errorFields(e));
    return { error: "Something went wrong and the change was not saved. Please try again." };
  }
}
