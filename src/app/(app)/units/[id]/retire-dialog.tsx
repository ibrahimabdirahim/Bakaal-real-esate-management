"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, Archive, Info, RotateCcw, X } from "lucide-react";
import { ActionForm, SubmitButton, inputClass } from "@/components/forms";
import type { ActionState } from "@/server/action";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";

type Agreement = { id: string; type: "RENTAL" | "OWNERSHIP" | "MANAGEMENT"; party: { id: string; displayName: string }; startDate: string; endDate: string | null; startsLater: boolean };
export type RetireReview = {
  unit: { id: string; unitNumber: string; floor: string | null; unitType: string | null; building: string };
  classification: string;
  holders: { id: string; name: string; categories: string }[];
  blockers: Agreement[];
  lastAgreement: { id: string; label: string; account: string; status: string; endDate: string | null } | null;
  outstanding: number | null;
  openWorkOrders: { id: string; number: string; title: string; status: string }[] | null;
};

const AGREEMENT_WORDS = { RENTAL: "Rental agreement", OWNERSHIP: "Ownership record", MANAGEMENT: "Management agreement" } as const;
/** How each kind of agreement is resolved before the unit can be retired (the existing agreement workflow). */
const RESOLVE: Record<Agreement["type"], string> = {
  RENTAL: "The tenancy must be ended through the agreement first. The tenant's invoices, payments and any arrears stay on the account.",
  OWNERSHIP: "This is the owner's ownership record. End it through the agreement first (e.g. when the unit was sold or transferred); the owner's account and ownership history are kept.",
  MANAGEMENT: "BAKAAL's management agreement must be ended through the agreement first (the ownership record cannot end before it). Management fees, invoices, payments and expenses are kept.",
};

/** A small modal: opened by its button, or already open when the page was opened for it (?retire=1). */
function Modal({ title, icon: Icon, open, onClose, children }: { title: string; icon: typeof Archive; open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="retire-title" className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border border-line bg-white p-0 text-ink shadow-xl backdrop:bg-slate-900/40">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-white px-5 py-3">
        <h2 id="retire-title" className="flex items-center gap-2 text-base font-semibold">
          <Icon className="size-4 text-primary-600" aria-hidden /> {title}
        </h2>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-slate-500 hover:bg-slate-100">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {open && children}
    </dialog>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3 sm:block">
          <dt className="text-xs text-muted">{k}</dt>
          <dd className="text-right font-medium sm:text-left">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Retire Unit: the unit's situation, then either what must be resolved first (an agreement in force:
 * nothing can be retired, and nothing is ended here), or the reason, notes and a final confirmation.
 * The server checks everything again when retiring.
 */
export function RetireUnitDialog({ review, action, reasons, initiallyOpen }: { review: RetireReview; action: (s: ActionState, f: FormData) => Promise<ActionState>; reasons: Record<string, string>; initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [sure, setSure] = useState(false);
  const blocked = review.blockers.length > 0;
  const ready = !!reason && (reason !== "OTHER" || other.trim().length >= 3) && sure;
  const u = review.unit;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
        <Archive className="size-4" aria-hidden /> Retire unit
      </button>
      <Modal title={`Retire unit ${u.unitNumber}`} icon={Archive} open={open} onClose={() => setOpen(false)}>
        <div className="space-y-4 px-5 py-4" data-retire-review>
          <section>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">Unit retirement review</h3>
            <Facts
              rows={[
                ["Unit", u.unitNumber],
                ["Building", u.building],
                ["Unit type", u.unitType ?? "—"],
                ["Floor", u.floor ?? "—"],
                ["Current classification", review.classification],
                ["Occupant / owner", review.holders.length ? review.holders.map((h) => `${h.name} (${h.categories})`).join("; ") : "None"],
                ["Agreement", blocked ? `${review.blockers.length} in force or starting later` : review.lastAgreement ? `${review.lastAgreement.label} with ${review.lastAgreement.account}: ${review.lastAgreement.status.toLowerCase()}${review.lastAgreement.endDate ? ` (${formatDate(review.lastAgreement.endDate)})` : ""}` : "Never had one"],
                ...(review.outstanding != null ? ([["Owed on this unit", formatMoney(review.outstanding)]] as [string, ReactNode][]) : []),
                ...(review.openWorkOrders ? ([["Maintenance", review.openWorkOrders.length ? `${review.openWorkOrders.length} open work order(s)` : "No open work orders"]] as [string, ReactNode][]) : []),
              ]}
            />
          </section>

          {blocked ? (
            <section className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-retire-blocked>
              <p className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="size-4 shrink-0" aria-hidden /> This unit cannot be retired yet
              </p>
              <ul className="mt-2 space-y-2">
                {review.blockers.map((a) => (
                  <li key={a.id}>
                    <span className="font-medium">{`${AGREEMENT_WORDS[a.type]} — ${a.party.displayName}`}</span>
                    <span className="block text-xs">{`${a.startsLater ? "Starts" : "In force since"} ${formatDate(a.startDate)} · ${a.endDate ? `ends ${formatDate(a.endDate)}` : "open-ended"}`}</span>
                    <span className="block text-xs">{RESOLVE[a.type]}</span>
                    <Link href={`/agreements/${a.id}`} className="text-xs font-medium text-primary-700 underline">Open the agreement →</Link>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs">Retiring never ends or cancels an agreement, and never clears money owed.</p>
            </section>
          ) : (
            <ActionForm action={action} className="space-y-4">
              {(state) => (
                <>
                  {(review.outstanding ?? 0) > 0 && (
                    <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                      {`${formatMoney(review.outstanding!)} is still owed on this unit's invoices. Retiring does not clear it: it stays on the account(s) and in the reports.`}
                    </p>
                  )}
                  {(review.openWorkOrders?.length ?? 0) > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                      <p className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                        {`${review.openWorkOrders!.length} work order(s) on this unit are still open. Retiring does not close them.`}
                      </p>
                      <ul className="mt-1 ml-6 list-disc text-xs">
                        {review.openWorkOrders!.map((w) => (
                          <li key={w.id}>
                            <Link href={`/maintenance/${w.id}`} className="underline">{w.number}</Link> {w.title}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <label htmlFor="retire-reason" className="block text-sm font-medium text-slate-700">
                      Retirement reason<span className="text-red-600"> *</span>
                    </label>
                    <select id="retire-reason" name="reason" required value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass}>
                      <option value="">Choose a reason</option>
                      {Object.entries(reasons).map(([k, label]) => (
                        <option key={k} value={k}>{label}</option>
                      ))}
                    </select>
                  </div>
                  {reason === "OTHER" && (
                    <div>
                      <label htmlFor="retire-other" className="block text-sm font-medium text-slate-700">
                        Describe the reason<span className="text-red-600"> *</span>
                      </label>
                      <input id="retire-other" name="otherReason" required minLength={3} maxLength={300} value={other} onChange={(e) => setOther(e.target.value)} className={inputClass} />
                    </div>
                  )}
                  <div>
                    <label htmlFor="retire-notes" className="block text-sm font-medium text-slate-700">Retirement notes</label>
                    <textarea id="retire-notes" name="notes" rows={2} maxLength={1000} defaultValue={state?.values?.notes ?? ""} placeholder="Optional" className={inputClass} />
                  </div>

                  <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    <p className="flex items-center gap-1.5 font-medium text-ink">
                      <Info className="size-3.5 text-primary-600" aria-hidden /> What retiring does
                    </p>
                    <ul className="mt-1 ml-5 list-disc space-y-0.5">
                      <li>The unit leaves the active register and stays under the Retired filter.</li>
                      <li>Its accounts, agreements, invoices, payments, maintenance and audit history all remain.</li>
                      <li>It does not cancel any agreement, clear any balance or make any financial adjustment.</li>
                      <li>It can receive no new agreement until it is returned to use.</li>
                    </ul>
                  </div>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 size-4 rounded border-slate-300" />
                    {`I have reviewed unit ${u.unitNumber} and want to retire it.`}
                  </label>
                  <div className="flex flex-col-reverse gap-2 border-t border-line pt-3 sm:flex-row sm:justify-end">
                    <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
                      Cancel
                    </button>
                    <SubmitButton variant="danger" disabled={!ready}>Retire Unit</SubmitButton>
                  </div>
                </>
              )}
            </ActionForm>
          )}
          {blocked && (
            <div className="flex justify-end">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
                Close
              </button>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}

/** Return to use: a separate, confirmed action for a retired unit (audited; nothing else changes). */
export function ReturnToUseDialog({ unitNumber, action, initiallyOpen }: { unitNumber: string; action: (s: ActionState, f: FormData) => Promise<ActionState>; initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [sure, setSure] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
        <RotateCcw className="size-4" aria-hidden /> Return to use
      </button>
      <Modal title={`Return unit ${unitNumber} to use`} icon={RotateCcw} open={open} onClose={() => setOpen(false)}>
        <ActionForm action={action} className="space-y-4 px-5 py-4">
          <p className="text-sm text-slate-700">The unit will appear in the active register again and can receive new agreements. Its history, including the retirement record, is unchanged.</p>
          <div>
            <label htmlFor="return-reason" className="block text-sm font-medium text-slate-700">Reason</label>
            <input id="return-reason" name="reason" maxLength={300} placeholder="Optional, e.g. renovation finished" className={inputClass} />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 size-4 rounded border-slate-300" />
            {`Return unit ${unitNumber} to use.`}
          </label>
          <div className="flex flex-col-reverse gap-2 border-t border-line pt-3 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
              Cancel
            </button>
            <SubmitButton disabled={!sure}>Return to use</SubmitButton>
          </div>
        </ActionForm>
      </Modal>
    </>
  );
}
