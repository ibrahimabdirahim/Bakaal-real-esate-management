"use client";

import type { ReactNode } from "react";
import { BadgeInfo, Building2, Phone, Settings2 } from "lucide-react";
import { ActionForm, Select, SubmitButton, TextArea, TextInput } from "@/components/forms";
import type { ActionState } from "@/server/action";
import { LogoPicker } from "./logo-picker";

const TYPES = [
  { value: "RESIDENTIAL", label: "Residential" },
  { value: "COMMERCIAL", label: "Commercial" },
  { value: "MIXED_USE", label: "Mixed use" },
];

export interface PropertyDefaults {
  name?: string;
  code?: string | null;
  type?: string;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  description?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  managerUserId?: string | null;
  currency?: string;
  timezone?: string;
  totalUnits?: number | null;
}

/** One titled group of the property form. */
function Section({ icon: Icon, title, hint, children }: { icon: typeof Building2; title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-xl border border-line bg-white p-4 sm:p-5">
      <legend className="flex items-center gap-2 px-1 text-sm font-semibold text-ink">
        <Icon className="size-4 text-primary-600" aria-hidden />
        {title}
      </legend>
      {hint && <p className="-mt-1 mb-3 text-xs text-muted">{hint}</p>}
      <div className="space-y-4">{children}</div>
    </fieldset>
  );
}

/**
 * The property details form (register and edit), in four sections. The code is fixed once set; the
 * currency once money is recorded. The profile image is optional and saved with the form.
 */
export function PropertyForm({
  action,
  defaults = {},
  managers,
  currencies,
  timeZones,
  codeLocked = false,
  currencyLocked = false,
  submitLabel,
  logoUrl = null,
  logoRecommended,
  withLogo = true,
}: {
  /** Registration only: an existing property's image is saved on its own form (PropertyImageForm). */
  withLogo?: boolean;
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  defaults?: PropertyDefaults;
  managers: { value: string; label: string }[];
  currencies: readonly string[];
  timeZones: readonly string[];
  codeLocked?: boolean;
  currencyLocked?: boolean;
  submitLabel: string;
  /** The current image (edit), if any. */
  logoUrl?: string | null;
  logoRecommended: string;
}) {
  return (
    <ActionForm action={action} className="space-y-5">
      <Section icon={BadgeInfo} title="Property identity" hint="How the property appears in the switcher, on screens, invoices, receipts, statements and every report.">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput label="Property name" name="name" required defaultValue={defaults.name ?? ""} />
          <TextInput
            label="Property code"
            name="code"
            required={!codeLocked}
            readOnly={codeLocked}
            defaultValue={defaults.code ?? ""}
            placeholder="e.g. EST-02"
            hint={codeLocked ? "Fixed once set (it identifies the property in lists and reports)." : "Capital letters, digits and dashes, 2–12 characters. Cannot change later."}
          />
        </div>
        {withLogo && (
          <div>
            <p className="mb-2 text-sm font-medium text-ink">Profile image</p>
            <LogoPicker currentUrl={logoUrl} name={defaults.name} recommended={logoRecommended} />
          </div>
        )}
      </Section>

      <Section icon={Building2} title="Property details">
        <div className="grid gap-4 sm:grid-cols-3">
          <Select label="Type" name="type" required defaultValue={defaults.type ?? "RESIDENTIAL"} options={TYPES} />
          <TextInput label="City" name="city" defaultValue={defaults.city ?? ""} />
          <TextInput label="Country" name="country" defaultValue={defaults.country ?? "Kenya"} />
        </div>
        <TextArea label="Address" name="address" defaultValue={defaults.address ?? ""} />
        <TextArea label="Description" name="description" defaultValue={defaults.description ?? ""} />
      </Section>

      <Section icon={Phone} title="Contact details" hint="Printed on invoices, receipts and statements when given.">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput label="Contact phone" name="contactPhone" defaultValue={defaults.contactPhone ?? ""} />
          <TextInput label="Contact e-mail" name="contactEmail" type="email" defaultValue={defaults.contactEmail ?? ""} />
        </div>
      </Section>

      <Section icon={Settings2} title="Management and configuration">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Property manager" name="managerUserId" placeholder="Not assigned" defaultValue={defaults.managerUserId ?? ""} options={managers} />
          <TextInput label="Total units (capacity)" name="totalUnits" inputMode="numeric" pattern="[0-9]*" defaultValue={defaults.totalUnits?.toString() ?? ""} hint="Optional: the physical number of units." />
          <Select
            label="Currency"
            name="currency"
            required
            defaultValue={defaults.currency ?? "KES"}
            options={currencies.map((c) => ({ value: c, label: c }))}
            disabled={currencyLocked}
            hint={currencyLocked ? "Fixed: the property has invoices, payments or expenses." : "Other currencies need an approved decision (D4)."}
          />
          {currencyLocked && <input type="hidden" name="currency" value={defaults.currency} />}
          <Select label="Time zone" name="timezone" required defaultValue={defaults.timezone ?? "Africa/Nairobi"} options={timeZones.map((z) => ({ value: z, label: z }))} hint="East Africa Time (UTC+3)." />
        </div>
      </Section>

      <div className="flex justify-end">
        <SubmitButton>{submitLabel}</SubmitButton>
      </div>
    </ActionForm>
  );
}
