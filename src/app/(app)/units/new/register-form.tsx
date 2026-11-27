"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Building, CheckCircle2, Home, Info, UserPlus } from "lucide-react";
import { ActionForm, Field, SubmitButton, TextArea, TextInput } from "@/components/forms";
import { UnitTypePicker } from "@/components/unit-type-picker";
import type { ActionState } from "@/server/action";
import { formatDate, isISODate } from "@/lib/dates";
import { formatMoney, tryCents } from "@/lib/money";
import { AccountFields, BillNowOption, ManagedByContext, Section, useAccountTypeTitle, type AccountTypeValue } from "../../accounts/new/account-create-form";
import { DuplicateError } from "../../accounts/party-form";
import { registerUnitAction } from "../actions";

type Mode = "UNIT_AND_ACCOUNT" | "UNIT_ONLY";
type Capacity = { configured: boolean; registered: number; capacity?: number; remaining?: number };

const MODES: { value: Mode; title: string; text: string; icon: typeof Home }[] = [
  { value: "UNIT_AND_ACCOUNT", title: "Unit & Account", text: "The unit with its tenant or owner and agreement.", icon: UserPlus },
  { value: "UNIT_ONLY", title: "Unit Only", text: "A vacant unit, without an account yet.", icon: Home },
];

/**
 * Register Unit & Account: the unit, and (unless Unit Only) its account and agreement, saved together.
 * "Review & Continue" asks the server to check everything without saving; the review then shows what
 * will be registered, and "Confirm Registration" saves it. The fields stay on the page (hidden) while
 * reviewing, so going back keeps everything and confirming sends exactly what was checked.
 */
export function RegisterForm(props: { propertyName: string; buildingName: string; blocks: { id: string; name: string }[]; capacity: Capacity | null; canAccount: boolean; canEditSensitive: boolean; maxBytes: number; billMonth: string | null; unitTypes: string[]; canAddType: boolean }) {
  // The selected property's name in the account types ("Purchased Unit Managed by <property>"); display only.
  const { propertyName, ...rest } = props;
  return (
    <ManagedByContext.Provider value={propertyName}>
      <ActionForm action={registerUnitAction} className="space-y-4">{(state) => <RegisterBody state={state} {...rest} />}</ActionForm>
    </ManagedByContext.Provider>
  );
}

function RegisterBody({
  state,
  buildingName: propertyLabel,
  blocks,
  capacity,
  canAccount,
  canEditSensitive,
  maxBytes,
  billMonth,
  unitTypes,
  canAddType,
}: {
  state: ActionState;
  unitTypes: string[];
  canAddType: boolean;
  buildingName: string;
  /** The selected property's blocks in use (multi-property); the block field shows only when there are some. */
  blocks: { id: string; name: string }[];
  capacity: Capacity | null;
  canAccount: boolean;
  canEditSensitive: boolean;
  maxBytes: number;
  billMonth: string | null;
}) {
  const v = state?.values;
  const [mode, setMode] = useState<Mode>(canAccount && v?.registrationType !== "UNIT_ONLY" ? "UNIT_AND_ACCOUNT" : "UNIT_ONLY");
  // The live summary: what the fields hold now (read from the form; nothing is calculated).
  const [snap, setSnap] = useState<Record<string, string>>(v ?? {});
  // The property (and block) the unit is registered in, as the summary and review show it.
  const blockName = blocks.find((b) => b.id === snap.blockId)?.name;
  const buildingName = blockName ? `${propertyLabel} · ${blockName}` : propertyLabel;
  const box = useRef<HTMLDivElement>(null);
  const readNow = () => {
    const form = box.current?.closest("form");
    if (form) setSnap(Object.fromEntries([...new FormData(form)].filter(([, x]) => typeof x === "string").map(([k, x]) => [k, String(x).trim()])));
  };
  // After the event, not during it: a re-render between a control's "input" and "change" events could
  // otherwise reset a controlled field (the unit type) before it takes the user's choice.
  const read = () => void setTimeout(readNow);
  // Also after the event: a submission's form reset (and the fields restoring themselves) happens first.
  useEffect(read, [mode, state]);
  // Reviewing once the server has checked this submission, until "Back to edit".
  const [backFrom, setBackFrom] = useState<ActionState>(undefined);
  const reviewing = !!state?.reviewed && backFrom !== state;
  const withAccount = mode === "UNIT_AND_ACCOUNT";
  const formKey = v ? JSON.stringify(v) : "new";
  const duplicates = state?.duplicates ?? [];

  const actions = (where: "main" | "aside") => (
    <div className={`flex flex-col gap-2 ${where === "main" ? "border-t border-line pt-4 sm:flex-row-reverse sm:items-center lg:hidden" : "hidden border-t border-line pt-4 lg:flex"}`}>
      {reviewing ? (
        <>
          <SubmitButton name="step" value="confirm">Confirm Registration</SubmitButton>
          <button type="button" onClick={() => setBackFrom(state)} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
            <ArrowLeft className="size-4" aria-hidden /> Back to edit
          </button>
        </>
      ) : (
        <>
          <SubmitButton name="step" value="review">Review &amp; Continue</SubmitButton>
          <Link href="/units" className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
            Cancel
          </Link>
        </>
      )}
    </div>
  );

  return (
    <div ref={box} onInput={read} onChange={read} className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_19rem] xl:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-4">
        {reviewing && <Review snap={snap} mode={mode} buildingName={buildingName} notes={state?.reviewed?.notes ?? []} />}

        {/* The fields: hidden (not removed) while reviewing. */}
        <div className={reviewing ? "hidden" : "space-y-4"}>
          <section className="rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)]">
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-slate-700">Registration type</legend>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {MODES.filter((m) => canAccount || m.value === "UNIT_ONLY").map((m) => (
                  <label
                    key={m.value}
                    className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary-500 ${mode === m.value ? "border-primary-500 bg-primary-50/60 ring-1 ring-primary-500" : "border-line hover:border-primary-500/50"}`}
                  >
                    <input type="radio" name="registrationType" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} className="sr-only" />
                    <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${mode === m.value ? "bg-primary-600 text-white" : "bg-primary-50 text-primary-600"}`}>
                      <m.icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-ink">{m.title}</span>
                      <span className="block text-xs leading-snug text-muted">{m.text}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </section>

          <Section icon={Building} title="Unit Details" description="Unit numbers are unique in the building.">
            <div key={`unit-${formKey}`} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextInput label="Unit ID / Name" name="unitNumber" required maxLength={30} defaultValue={v?.unitNumber ?? ""} placeholder="e.g. H1, A101, Shop 01" autoComplete="off" />
              <TextInput label="Floor" name="floor" maxLength={30} defaultValue={v?.floor ?? ""} placeholder="Optional" />
              <Field label="Unit type" name="unitType">
                <UnitTypePicker id="unitType" name="unitType" options={unitTypes} defaultValue={v?.unitType ?? ""} canAdd={canAddType} placeholder="Select unit type (optional)" invalid={!!state?.fieldErrors?.unitType} />
              </Field>
              <div>
                <p className="text-sm font-medium text-slate-700">Property</p>
                <p className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700" data-register-property>{propertyLabel}</p>
              </div>
              {blocks.length > 0 && (
                <Field label="Block" name="blockId">
                  <select id="blockId" name="blockId" defaultValue={v?.blockId ?? ""} className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500 focus:outline-none">
                    <option value="">No block</option>
                    {blocks.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </Field>
              )}
              <div className="sm:col-span-2">
                <TextArea label="Unit notes" name="unitNotes" rows={2} maxLength={2000} defaultValue={v?.unitNotes ?? ""} placeholder="Optional" />
              </div>
            </div>
            {capacity?.configured && (
              <p className="-mt-2 text-xs text-muted">
                {`${capacity.registered} of ${capacity.capacity} units registered.`}
                {capacity.remaining === 0 && " Every unit in the building's total is already registered: check this one is not a duplicate. You can still add it; the register will show the building as over capacity."}
              </p>
            )}
            {!withAccount && (
              <p className="flex items-start gap-2 rounded-lg bg-primary-50/70 px-3 py-2 text-xs text-slate-700">
                <Info className="mt-px size-3.5 shrink-0 text-primary-600" aria-hidden />
                The unit will be registered as vacant, with no account or agreement. Its tenant or owner can be added later from the Unit register.
              </p>
            )}
          </Section>

          {/* Kept on the page in Unit Only mode, hidden and disabled: disabled fields are neither sent nor
              validated, so Unit Only saves the unit alone, and switching back keeps what was typed. */}
          {canAccount && (
            <fieldset disabled={!withAccount} className={withAccount ? "m-0 min-w-0 space-y-4 border-0 p-0" : "hidden"} data-account-section>
              <AccountFields
                state={state}
                units={null}
                canEditSensitive={canEditSensitive}
                maxBytes={maxBytes}
                onTypeChange={read}
                titles={{ account: "Account Details", agreement: "Agreement Details" }}
              />
              {billMonth && <BillNowOption billMonth={billMonth} checked={v ? v.billNow === "on" : true} />}
            </fieldset>
          )}
          {duplicates.length > 0 && <DuplicateError duplicates={duplicates} isEdit={false} cancelHref="/units" />}
        </div>
        {actions("main")}
      </div>

      <aside className="space-y-3 lg:sticky lg:top-4" aria-label="Registration summary">
        <section className="rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)]">
          <h2 className="text-sm font-semibold text-ink">Registration Summary</h2>
          <Summary snap={snap} mode={mode} buildingName={buildingName} />
          {actions("aside")}
        </section>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- what the fields hold, for the summary and review

const money = (x: string | undefined) => {
  const c = x ? tryCents(x) : null;
  return c == null ? (x ?? "") : formatMoney(c);
};
const day = (x: string | undefined) => (x && isISODate(x) ? formatDate(x) : "");

/** The agreement terms entered for the account type, as label/value pairs (empty ones left out). */
function agreementRows(s: Record<string, string>, type: AccountTypeValue, full: boolean): [string, string][] {
  const rows: [string, string][] =
    type === "TENANT"
      ? [
          ["Monthly rent", money(s.rentAmount)],
          ["Deposit", money(s.depositAmount)],
          ["Start date", day(s.startDate)],
          ["End date", s.startDate ? day(s.endDate) || (full ? "Open-ended" : "") : ""],
          ...(full ? ([["Due day", s.dueDay], ["Grace period", s.graceDays ? `${s.graceDays} day(s)` : ""], ["Reference", s.reference]] as [string, string][]) : []),
        ]
      : [
          ["Owner from", day(s.ownerFrom)],
          ...(full ? ([["Ownership evidence", s.ownershipEvidence], ["Purchase date", day(s.purchaseDate)]] as [string, string][]) : []),
          ...(type === "MANAGED"
            ? ([
                ["Management start", day(s.mgmtStartDate)],
                ["Management end", s.mgmtStartDate ? day(s.mgmtEndDate) || (full ? "Open-ended" : "") : ""],
                ["Management fee", s.managementFee ? money(s.managementFee) : full ? "Not recorded (flagged for review)" : ""],
              ] as [string, string][])
            : []),
        ];
  return rows.filter(([, x]) => x);
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="space-y-1 text-sm">
      {rows.map(([k, x]) => (
        <div key={k} className="flex justify-between gap-3">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 text-right font-medium break-words text-ink">{x}</dd>
        </div>
      ))}
    </dl>
  );
}

const subhead = "mt-3 mb-1 text-[11px] font-semibold tracking-wide text-muted uppercase";

function Summary({ snap: s, mode, buildingName }: { snap: Record<string, string>; mode: Mode; buildingName: string }) {
  const typeTitle = useAccountTypeTitle();
  const type = (s.accountType || "TENANT") as AccountTypeValue;
  const unit = [["Unit", s.unitNumber], ["Floor", s.floor], ["Type", s.unitType], ["Property", buildingName]].filter(([, x]) => x) as [string, string][];
  const account = [["Type", typeTitle(type)], ["Name", s.displayName], ["Phone", s.phone]].filter(([, x]) => x) as [string, string][];
  const agreement = agreementRows(s, type, false);
  return (
    <div data-registration-summary>
      <p className={subhead}>Unit</p>
      <Rows rows={unit} />
      {mode === "UNIT_ONLY" ? (
        <p className="mt-3 rounded-md bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">Registered as vacant: no account or agreement.</p>
      ) : (
        <>
          <p className={subhead}>Account</p>
          <Rows rows={account} />
          {agreement.length > 0 && (
            <>
              <p className={subhead}>Agreement</p>
              <Rows rows={agreement} />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The review step: everything that will be registered, after the server checked it all. */
function Review({ snap: s, mode, buildingName, notes }: { snap: Record<string, string>; mode: Mode; buildingName: string; notes: string[] }) {
  const typeTitle = useAccountTypeTitle();
  const type = (s.accountType || "TENANT") as AccountTypeValue;
  const charges = Object.keys(s)
    .map((k) => k.match(/^charge(\d+)Description$/)?.[1])
    .filter((n): n is string => n != null && !!s[`charge${n}Description`])
    .map((n) => [`${s[`charge${n}Category`] === "SHARED_CHARGE" ? "Shared" : "Service"}: ${s[`charge${n}Description`]}`, `${money(s[`charge${n}Amount`])} / month`] as [string, string]);
  return (
    <section className="rounded-[var(--radius-card)] border border-primary-200 bg-white shadow-[var(--shadow-card)]" data-registration-review>
      <div className="flex items-start gap-3 border-b border-line px-5 py-4">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden />
        <div>
          <h2 className="text-base font-semibold text-ink">Review registration</h2>
          <p className="text-sm text-muted">
            {mode === "UNIT_ONLY"
              ? "Every detail was checked. The unit will be created without an account and will remain vacant."
              : "Every detail was checked. The unit, the account and its agreement will be registered together: if any part cannot be saved, nothing is saved."}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-x-8 gap-y-2 p-5 md:grid-cols-2">
        <div>
          <p className={subhead}>Unit</p>
          <Rows rows={[["Unit", s.unitNumber], ["Floor", s.floor], ["Type", s.unitType], ["Property", buildingName], ["Notes", s.unitNotes]].filter(([, x]) => x) as [string, string][]} />
        </div>
        {mode === "UNIT_AND_ACCOUNT" && (
          <>
            <div>
              <p className={subhead}>Account</p>
              <Rows rows={[["Type", typeTitle(type)], ["Name", s.displayName], ["Phone", s.phone], ["E-mail", s.email], ["ID / registration", s.idNumber]].filter(([, x]) => x) as [string, string][]} />
            </div>
            <div>
              <p className={subhead}>{type === "TENANT" ? "Rental agreement" : type === "OWNER" ? "Ownership record" : "Ownership and management agreement"}</p>
              <Rows rows={agreementRows(s, type, true)} />
            </div>
            {charges.length > 0 && (
              <div>
                <p className={subhead}>Approved charges</p>
                <Rows rows={charges} />
              </div>
            )}
          </>
        )}
      </div>
      {(notes.length > 0 || (mode === "UNIT_AND_ACCOUNT" && s.billNow === "on")) && (
        <div className="space-y-2 border-t border-line px-5 py-3 text-sm">
          {mode === "UNIT_AND_ACCOUNT" && s.billNow === "on" && <p className="text-slate-700">This month&rsquo;s invoice will be issued with the account, by the monthly billing rules.</p>}
          {notes.map((n) => (
            <p key={n} className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">{n}</p>
          ))}
        </div>
      )}
    </section>
  );
}
