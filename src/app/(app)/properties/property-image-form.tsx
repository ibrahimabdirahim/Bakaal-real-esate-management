"use client";

import { ActionForm, SubmitButton } from "@/components/forms";
import type { ActionState } from "@/server/action";
import { LogoPicker } from "./logo-picker";

/**
 * The property's profile image on its own (2026-11-26): choose or remove, see the preview, then "Save image".
 * Saving does not depend on the rest of the property's details. The server checks and stores it, the page and
 * the top-left branding refresh at once (new image URL, versioned by checksum), and the picker starts afresh.
 */
export function PropertyImageForm({ action, currentUrl, name, recommended }: { action: (s: ActionState, f: FormData) => Promise<ActionState>; currentUrl: string | null; name: string; recommended: string }) {
  return (
    <ActionForm action={action} className="space-y-4">
      <LogoPicker currentUrl={currentUrl} name={name} recommended={recommended} />
      <div className="flex justify-end">
        <SubmitButton>Save image</SubmitButton>
      </div>
    </ActionForm>
  );
}
