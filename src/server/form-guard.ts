// Form integrity checks run by runAction (src/server/action.ts) for every ActionForm submission.
import type { Actor } from "@/server/auth/actor";
import { CONTEXT_FIELD, SUBMISSION_FIELD } from "@/lib/form-guard";

/**
 * A form rendered for one property context must be saved in that context. If the user switched property
 * (another tab, or the switcher) after the page was rendered, the cookie now names another property, and
 * a save would land in the wrong one. Refused instead; nothing is saved. Forms without the field (scripts,
 * older clients) are not checked here: the services still check every record's property.
 */
export function staleContext(actor: Actor, form: FormData): string | null {
  const sent = form.get(CONTEXT_FIELD);
  if (typeof sent !== "string" || actor.propertyId === undefined) return null;
  const now = actor.propertyId ?? "ALL";
  if (sent === now) return null;
  return "The property was changed after this page was opened, so nothing was saved. Reload the page, check the details for the property now selected, and save again.";
}

export const DUPLICATE = "\u0000duplicate";
const SUBMISSION_TTL_MS = 30 * 60 * 1000;
/** token → "pending" (being saved) or "saved" (with its time). Per server process. */
const submissions = new Map<string, { state: "pending" | "saved"; at: number }>();

/**
 * Duplicate-submission guard: each ActionForm sends a fresh token per attempt; a token that is being saved
 * or was saved is refused, so a double click, a resent request or a retry after a slow answer cannot
 * create a second record. A failed save frees its token (the user corrects and retries). The memory is
 * per server process (one instance today); database rules (unique keys, locks) remain the final guard.
 */
export function claimSubmission(actor: Actor, form: FormData): string | null | typeof DUPLICATE {
  const raw = form.get(SUBMISSION_FIELD);
  if (typeof raw !== "string" || raw.length < 8 || raw.length > 100) return null;
  const now = Date.now();
  if (submissions.size > 5000) for (const [k, v] of submissions) if (now - v.at > SUBMISSION_TTL_MS) submissions.delete(k);
  const key = `${actor.id}:${raw}`;
  const seen = submissions.get(key);
  if (seen && now - seen.at <= SUBMISSION_TTL_MS) return DUPLICATE;
  submissions.set(key, { state: "pending", at: now });
  return key;
}

export function settleSubmission(key: string, saved: boolean) {
  if (saved) submissions.set(key, { state: "saved", at: Date.now() });
  else submissions.delete(key);
}

export function isRedirect(e: unknown): boolean {
  return typeof e === "object" && e !== null && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");
}

