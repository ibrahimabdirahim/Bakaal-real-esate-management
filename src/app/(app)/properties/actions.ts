"use server";

import { z } from "zod";
import { cookies } from "next/headers";
import { finish, parseForm, runAction, type ActionState } from "@/server/action";
import { getActor, PROPERTY_COOKIE } from "@/server/auth/session";
import { accessibleProperties } from "@/server/properties/access";
import { createBlock, createProperty, setBlockActive, setPropertyStatus, setUserPropertyAccess, updateProperty, PROPERTY_TYPES } from "@/server/services/properties";
import { optionalInt, optionalText, requiredText } from "@/server/validation";
import { MAX_BUILDING_UNITS } from "@/lib/capacity";
import { normalizeLogo, setPropertyLogo } from "@/server/properties/logo";

/** The chosen image file, if any (an empty file input sends a 0-byte file). */
async function logoFile(form: FormData): Promise<Uint8Array | null> {
  const f = form.get("logo");
  if (!f || typeof f === "string" || f.size === 0) return null;
  return new Uint8Array(await f.arrayBuffer());
}

/**
 * The property switcher. The choice is only a preference stored per browser: the server accepts it on
 * each request only if the user may reach that property (session.ts), so a forged value changes nothing.
 */
export async function switchPropertyAction(form: FormData): Promise<void> {
  const actor = await getActor();
  if (!actor) return;
  const choice = String(form.get("propertyId") ?? "");
  const returnTo = String(form.get("returnTo") ?? "/");
  const allowed = choice === "ALL" || (await accessibleProperties(actor, { includeArchived: true })).some((p) => p.id === choice);
  if (allowed) {
    (await cookies()).set(PROPERTY_COOKIE, choice, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  }
  const local = returnTo.startsWith("/") && !returnTo.startsWith("//") && !returnTo.includes("\\") ? returnTo : "/";
  // "Switch to this record's property" (keep=1) stays on the record; otherwise a record page of the previous
  // property would not belong to the new one, so go to its section instead.
  const target = form.get("keep") === "1" && allowed ? local : local.replace(/^(\/[a-z-]+)\/[^/?]+.*$/, "$1");
  finish(target || "/");
}

const propertySchema = z.object({
  name: requiredText("Property name", 150),
  code: optionalText(12).transform((v) => (v ? v.toUpperCase() : null)),
  type: z.enum(PROPERTY_TYPES, { message: "Choose the property type." }),
  address: optionalText(300),
  city: optionalText(100),
  country: optionalText(100),
  description: optionalText(1000),
  contactPhone: optionalText(40),
  contactEmail: optionalText(150),
  managerUserId: optionalText(40),
  currency: requiredText("Currency", 3),
  timezone: requiredText("Time zone", 60),
  totalUnits: optionalInt("Total units", 1, MAX_BUILDING_UNITS),
});

export async function createPropertyAction(_: ActionState, form: FormData): Promise<ActionState> {
  let id = "";
  let logoFailed = false;
  const state = await runAction(async (actor) => {
    const input = parseForm(propertySchema, form);
    const logo = await logoFile(form);
    if (logo) await normalizeLogo(logo); // a refused image stops the registration before anything is saved
    id = (await createProperty(actor, input)).id;
    // The new property becomes the selected one: its set-up (image, blocks, activation) is done in its own context.
    (await cookies()).set(PROPERTY_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
    if (logo) {
      try {
        await setPropertyLogo({ ...actor, propertyId: id }, id, logo);
      } catch {
        logoFailed = true; // the property is registered; the image can be added on its page
      }
    }
  }, form);
  if (state?.error) return state;
  finish(`/properties/${id}?created=1${logoFailed ? "&logo=failed" : ""}`);
}

export async function updatePropertyAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    await updateProperty(actor, id, parseForm(propertySchema, form));
    return "Property saved.";
  }, form);
}

/**
 * The profile image of an existing property, saved on its own ("Save image"): a new file replaces the
 * current one; "Remove image" then Save removes it. Checked on the server (type from the bytes, size,
 * dimensions); the property must be the selected one (decision 2026-11-26).
 */
export async function updatePropertyLogoAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    const logo = await logoFile(form);
    if (logo) {
      await setPropertyLogo(actor, id, logo);
      return "Image saved. It now appears in the top bar, the property switcher and the property's documents.";
    }
    if (form.get("removeLogo") === "1") {
      await setPropertyLogo(actor, id, null);
      return "Image removed. The property's initials are shown instead.";
    }
    return { error: "Choose an image first (Upload image), or Remove image, then Save image." };
  }, form);
}

export async function setPropertyStatusAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    const { status, reason } = parseForm(z.object({ status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]), reason: requiredText("Reason", 300) }), form);
    await setPropertyStatus(actor, id, status, reason);
    return `Property is now ${status.toLowerCase()}.`;
  }, form);
}

export async function createBlockAction(propertyId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    const { name } = parseForm(z.object({ name: requiredText("Block name", 60) }), form);
    await createBlock(actor, propertyId, name);
    return `Block ${name} added.`;
  }, form);
}

export async function setBlockActiveAction(blockId: string, isActive: boolean, _: ActionState): Promise<ActionState> {
  return runAction(async (actor) => {
    await setBlockActive(actor, blockId, isActive);
    return isActive ? "Block returned to use." : "Block taken out of use.";
  });
}

export async function setUserPropertyAccessAction(userId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    const all = form.get("allProperties") === "on";
    const propertyIds = form.getAll("propertyIds").map(String).filter(Boolean);
    await setUserPropertyAccess(actor, userId, { allProperties: all, propertyIds });
    return "Property access saved. It applies from the user's next page.";
  }, form);
}
