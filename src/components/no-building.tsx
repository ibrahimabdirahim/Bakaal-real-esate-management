import Link from "next/link";
import type { ComponentProps } from "react";
import type { Actor } from "@/server/auth/actor";
import { Notice, PageHeader } from "@/components/ui";
import { SelectPropertyPrompt } from "@/components/select-property-prompt";

/**
 * Shown instead of a page that needs the building profile before any exists (for example right
 * after the data is cleared): administrators get the link to create it, everyone else whom to ask.
 */
export function NoBuilding({ actor, path, ...header }: { actor: Actor; /** This page, to come back to after choosing a property. */ path?: string } & ComponentProps<typeof PageHeader>) {
  if (actor.propertyId === null) {
    // All-properties mode is read-only: the page records into one property, so the user picks it first.
    return (
      <>
        <PageHeader {...header} />
        <SelectPropertyPrompt actor={actor} path={path} />
      </>
    );
  }
  return (
    <>
      <PageHeader {...header} />
      <Notice>
        No building has been set up yet.{" "}
        {actor.role === "ADMIN" ? (
          <Link href="/settings" className="font-medium underline">
            Create the building profile in Settings
          </Link>
        ) : (
          "Ask a system administrator to create the building profile."
        )}
      </Notice>
    </>
  );
}
