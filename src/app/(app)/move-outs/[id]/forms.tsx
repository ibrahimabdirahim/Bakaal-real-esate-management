"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Plus, Trash2, X } from "lucide-react";
import { ActionForm, FormMessage, Select, SubmitButton, TextArea, TextInput, inputClass } from "@/components/forms";
import type { ActionState } from "@/server/action";
import { CONDITIONS, INSPECTION_AREAS, METER_TYPES, MOVE_OUT_REASONS, READINESS, SECTION_STATUS_LABELS, type Handover, type Inspection, type MeterType, type SectionKey, type SectionStatus } from "@/lib/move-out";

type Action = (s: ActionState, f: FormData) => Promise<ActionState>;
type Option = { value: string; label: string };
const opts = (o: Record<string, string>): Option[] => Object.entries(o).map(([value, label]) => ({ value, label }));
const bare = inputClass.replace("mt-1.5 ", "");
const small = inputClass.replace("mt-1.5 ", "mt-1 ");
const CHIP: Record<SectionStatus, string> = { OPEN: "bg-slate-100 text-slate-600", DONE: "bg-emerald-50 text-emerald-700", ATTENTION: "bg-amber-50 text-amber-800" };

/** One section of the form: a heading with its status chip, compact content. */
function Section({ id, title, status, children, hint }: { id: SectionKey; title: string; status?: SectionStatus; children: ReactNode; hint?: ReactNode }) {
  return (
    <section aria-labelledby={`mo-${id}`} data-section={id} className="border-t border-line px-5 py-4 first:border-t-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={`mo-${id}`} className="text-sm font-semibold text-ink">{title}</h2>
        {status && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${CHIP[status]}`} data-section-status={status}>{SECTION_STATUS_LABELS[status]}</span>}
      </div>
      {hint && <p className="-mt-1 mb-3 text-xs text-muted">{hint}</p>}
      {children}
    </section>
  );
}

export interface MoveOutFormData {
  notice: { noticeDate: string; expectedDate: string; reason: string; reasonOther: string; notes: string };
  inspection: Inspection | null;
  handover: Handover | null;
  /** Meters the unit has had readings for (type and reference), with the latest reading. */
  unitMeters: { meterType: MeterType; meterRef: string | null; lastReading: string; lastDate: string; thisMoveOut: boolean }[];
  /** Readings recorded on this move-out so far (they cannot be changed; a correction is a new reading). */
  readingsCount: number;
  evidence: Option[];
  linkedWorkOrders: { id: string; number: string; title: string; status: string }[];
  unitWorkOrders: Option[];
  today: string;
}

/**
 * The single Tenant Move-Out form (2026-11-23): details, property condition, damage, meter readings, keys,
 * unit readiness and the final confirmation on one page, saved together ("Save Move-Out") or saved and
 * finalised in one transaction ("Finalize Move-Out", after a confirmation). Submitted by hand so a refused
 * save keeps everything typed (React would otherwise reset the fields). The documents card (its own upload
 * form) sits between the sections and the final confirmation, so the final controls join this form through
 * the `form` attribute.
 */
export function MoveOutForm({
  formId,
  action,
  readOnly,
  data,
  sections,
  documents,
  final,
  workOrders,
}: {
  formId: string;
  action: Action;
  readOnly: boolean;
  data: MoveOutFormData;
  sections: Record<SectionKey, SectionStatus>;
  documents: ReactNode;
  /** The final confirmation (in progress, may manage) or null (read-only). */
  final: null | { summary: [string, string][]; required: string[]; recommended: string[]; defaultDate: string; canSetReadiness: boolean; cancel: ReactNode };
  /** Work-order controls (open / link), for those who may manage both agreements and work orders. */
  workOrders: null | { open: Action; link: Action };
}) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  const [reason, setReason] = useState(data.notice.reason);
  const insp = data.inspection;
  const general = (item: string) => insp?.items.find((i) => i.area === "GENERAL" && i.item === item);
  const earlierItems = (insp?.items ?? []).filter((i) => i.area !== "GENERAL" && (i.condition || i.notes));
  const [damageFound, setDamageFound] = useState(insp?.damageFound === true || (insp?.damageFound == null && (insp?.damages.length ?? 0) > 0) ? "yes" : insp?.damageFound === false ? "no" : "");
  const [damages, setDamages] = useState<number[]>(insp?.damages.length ? insp.damages.map((_, i) => i) : [0]);
  const d = (n: number) => insp?.damages[n];
  const out = insp?.outstanding;
  const [maintenance, setMaintenance] = useState(out?.maintenance ?? false);
  const [cleaning, setCleaning] = useState(out?.cleaning ?? false);
  const [other, setOther] = useState(out?.other ?? false);
  const startKeys = data.handover?.keys ?? [];
  const [keys, setKeys] = useState(startKeys.map((k, i) => ({ id: i, name: k.name, notes: k.notes ?? "", issued: k.issued == null ? "" : String(k.issued), returned: String(k.returned) })));
  const outstanding = keys.reduce((t, k) => t + (k.issued !== "" ? Math.max(0, Number(k.issued) - Number(k.returned || 0)) : 0), 0);
  const setKey = (id: number, field: "issued" | "returned", v: string) => setKeys(keys.map((k) => (k.id === id ? { ...k, [field]: v } : k)));
  // Meter rows: the unit's known meters, else electricity and water; more can be added.
  const known = data.unitMeters.map((m) => ({ type: m.meterType, ref: m.meterRef ?? "", last: `${m.lastReading} (${m.lastDate})`, fixed: true }));
  const defaults = (["ELECTRICITY", "WATER"] as const).filter((t) => !known.some((k) => k.type === t)).map((t) => ({ type: t, ref: "", last: "", fixed: false }));
  const [extraMeters, setExtraMeters] = useState(0);
  const meterRows = [...known, ...defaults, ...Array.from({ length: extraMeters }, () => ({ type: "OTHER" as MeterType, ref: "", last: "", fixed: false }))];
  const readiness = maintenance ? "MAINTENANCE_REQUIRED" : cleaning ? "CLEANING_REQUIRED" : "INSPECTION_PENDING";
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (confirmOpen && ref.current && !ref.current.open) ref.current.showModal();
    if (!confirmOpen && ref.current?.open) ref.current.close();
  }, [confirmOpen]);
  const lock = readOnly || pending;

  return (
    <>
      <form
        id={formId}
        action={dispatch} // before hydration or without JavaScript: an ordinary server-action submission
        onSubmit={(e) => {
          e.preventDefault();
          const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          const fd = new FormData(e.currentTarget, submitter);
          setConfirmOpen(false);
          startTransition(() => dispatch(fd));
        }}
        className="rounded-[var(--radius-card)] border border-line bg-white shadow-[var(--shadow-card)]"
        aria-label="Tenant move-out form"
      >
        <fieldset disabled={lock} className="m-0 min-w-0 border-0 p-0">
          {/* C. Move-out details */}
          <Section id="details" title="Move-out details" status={sections.details}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <TextInput label="Notice received" name="noticeDate" type="date" max={data.today} defaultValue={data.notice.noticeDate} />
              <TextInput label="Expected move-out" name="expectedDate" type="date" defaultValue={data.notice.expectedDate} />
              <Select label="Reason" name="reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Choose a reason" options={opts(MOVE_OUT_REASONS)} hint="Required to finalise." />
              {reason === "OTHER" && <TextInput label="Describe the reason" name="reasonOther" required minLength={3} maxLength={300} defaultValue={data.notice.reasonOther} />}
            </div>
            <div className="mt-4">
              <TextArea label="Notes" name="notes" rows={2} maxLength={2000} defaultValue={data.notice.notes} placeholder="Optional" />
            </div>
          </Section>

          {/* D. Property condition */}
          <Section id="inspection" title="Property condition and inspection" status={sections.inspection}>
            <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <span className="font-medium">Inspection completed?</span>
              {(["yes", "no"] as const).map((v) => (
                <label key={v} className="flex items-center gap-1.5">
                  <input type="radio" name="inspectionCompleted" value={v} defaultChecked={(insp?.completed ? "yes" : "no") === v} className="size-4 border-slate-300" /> {v === "yes" ? "Yes" : "No"}
                </label>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2" data-checklist>
              {INSPECTION_AREAS.GENERAL.items.map((item) => (
                <div key={item} className="grid grid-cols-[1fr_9rem] items-center gap-2 sm:grid-cols-[7.5rem_9rem_1fr]">
                  <span className="text-sm">{item}</span>
                  <select name={`cond:GENERAL:${item}`} defaultValue={general(item)?.condition ?? ""} aria-label={`${item} condition`} className={bare}>
                    <option value="">Not checked</option>
                    {Object.entries(CONDITIONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <input name={`note:GENERAL:${item}`} defaultValue={general(item)?.notes ?? ""} placeholder="Note" maxLength={500} aria-label={`${item} note`} className={`${bare} col-span-2 sm:col-span-1`} />
                </div>
              ))}
            </div>
            <div className="mt-4">
              <TextArea label="Property condition summary" name="inspectionSummary" rows={2} maxLength={2000} defaultValue={insp?.notes ?? ""} placeholder="Optional" />
            </div>
            {earlierItems.length > 0 && (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-xs text-muted">{`Earlier checklist entries (${earlierItems.length}), kept as recorded`}</summary>
                <ul className="mt-1 ml-5 list-disc text-xs text-slate-700">
                  {earlierItems.map((i) => <li key={`${i.area}:${i.item}`}>{`${INSPECTION_AREAS[i.area].label} · ${i.item}: ${i.condition ? CONDITIONS[i.condition] : "—"}${i.notes ? ` — ${i.notes}` : ""}`}</li>)}
                </ul>
              </details>
            )}
          </Section>

          {/* E. Damage */}
          <Section id="damage" title="Damage" status={sections.damage} hint="Recorded only: damage never creates a charge, a deduction from the deposit, an invoice or a credit note.">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <span className="font-medium">Damage found?</span>
              {(["yes", "no"] as const).map((v) => (
                <label key={v} className="flex items-center gap-1.5">
                  <input type="radio" name="damageFound" value={v} checked={damageFound === v} onChange={() => setDamageFound(v)} className="size-4 border-slate-300" /> {v === "yes" ? "Yes" : "No"}
                </label>
              ))}
            </div>
            {/* Hidden (and not sent) unless Yes; what was typed stays if the answer is changed back. */}
            <fieldset disabled={damageFound !== "yes"} hidden={damageFound !== "yes"} className="m-0 mt-3 min-w-0 space-y-3 border-0 p-0" data-damage-section>
              {damages.map((n, i) => (
                <div key={n} className="rounded-lg border border-line p-3" data-damage-row>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[14rem_1fr_auto]">
                    <TextInput label={`Location ${i + 1}`} name={`dmg:${n}:location`} defaultValue={d(n)?.item ?? ""} maxLength={120} placeholder="e.g. Kitchen sink" />
                    <TextInput label="Damage description" name={`dmg:${n}:description`} defaultValue={d(n)?.description ?? ""} maxLength={1000} />
                    {!lock && damages.length > 1 && (
                      <button type="button" onClick={() => setDamages(damages.filter((x) => x !== n))} aria-label={`Remove damage ${i + 1}`} className="mt-6 inline-flex size-9 items-center justify-center self-start rounded-lg border border-slate-300 text-slate-500 hover:bg-red-50 hover:text-red-700">
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    )}
                  </div>
                  <div className="mt-3">
                    <TextInput label="Additional notes" name={`dmg:${n}:notes`} defaultValue={d(n)?.notes ?? d(n)?.action ?? ""} maxLength={1000} placeholder="Optional" />
                  </div>
                  {/* Kept from earlier records; not shown. */}
                  {d(n) && <input type="hidden" name={`dmg:${n}:severity`} value={d(n)!.severity} />}
                  {d(n)?.action && <input type="hidden" name={`dmg:${n}:action`} value={d(n)!.action!} />}
                  {d(n)?.maintenance && <input type="hidden" name={`dmg:${n}:maintenance`} value="on" />}
                  {data.evidence.length > 0 ? (
                    <fieldset className="mt-2">
                      <legend className="text-xs font-medium text-slate-600">Photos (attached under Documents below)</legend>
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                        {data.evidence.map((e) => (
                          <label key={e.value} className="flex items-center gap-1.5 text-xs">
                            <input type="checkbox" name={`dmg:${n}:evidence`} value={e.value} defaultChecked={d(n)?.evidenceIds.includes(e.value)} className="size-3.5 rounded border-slate-300" /> {e.label}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ) : (
                    <p className="mt-2 text-xs text-muted">To add photos, attach them under Documents below (Inspection photo or Damage evidence); they can then be linked here.</p>
                  )}
                </div>
              ))}
              {!lock && (
                <button type="button" onClick={() => setDamages([...damages, Math.max(-1, ...damages) + 1])} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
                  <Plus className="size-4" aria-hidden /> Add another damage
                </button>
              )}
            </fieldset>
          </Section>

          {/* F. Meter readings */}
          <Section
            id="meters"
            title="Final meter readings"
            status={sections.meters}
            hint={data.unitMeters.length ? "Readings are kept as history and cannot be changed; a correction is recorded as a new reading. No utility charge is calculated." : "No meter readings were recorded for this unit before. Enter the final readings of the meters it has; leave blank if it has none."}
          >
            <div key={data.readingsCount} className="space-y-2" data-meter-rows>
              <div className="hidden grid-cols-[9rem_9rem_1fr_9rem_10rem] gap-2 text-xs text-muted sm:grid">
                <span>Meter</span><span>Reference</span><span>Previous reading</span><span>Final reading</span><span>Reading date</span>
              </div>
              {meterRows.map((m, n) => (
                <div key={n} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[9rem_9rem_1fr_9rem_10rem]" data-meter-row>
                  {m.fixed || m.type !== "OTHER" ? (
                    <>
                      <span className="text-sm font-medium">{METER_TYPES[m.type]}</span>
                      <input type="hidden" name={`meter:${n}:type`} value={m.type} />
                    </>
                  ) : (
                    <select name={`meter:${n}:type`} defaultValue="OTHER" aria-label="Meter type" className={bare}>
                      {Object.entries(METER_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  )}
                  {m.fixed ? (
                    <>
                      <span className="text-sm text-slate-700">{m.ref || "—"}</span>
                      <input type="hidden" name={`meter:${n}:ref`} value={m.ref} />
                    </>
                  ) : (
                    <input name={`meter:${n}:ref`} placeholder="Reference (optional)" maxLength={60} aria-label={`${METER_TYPES[m.type]} meter reference`} className={bare} />
                  )}
                  <span className="col-span-2 text-xs text-muted sm:col-span-1">{m.last ? `Previous: ${m.last}` : "No previous reading"}</span>
                  <input name={`meter:${n}:reading`} inputMode="decimal" placeholder="Final reading" aria-label={`${METER_TYPES[m.type]} final reading`} className={bare} />
                  <input name={`meter:${n}:date`} type="date" max={data.today} defaultValue={data.today} aria-label={`${METER_TYPES[m.type]} reading date`} className={bare} />
                </div>
              ))}
              {!lock && (
                <button type="button" onClick={() => setExtraMeters(extraMeters + 1)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
                  <Plus className="size-4" aria-hidden /> Add another meter
                </button>
              )}
            </div>
          </Section>

          {/* G. Keys and handover */}
          <Section id="keys" title="Keys and handover" status={sections.keys}>
            {keys.length === 0 && <p className="mb-2 text-sm text-muted">No keys or access items are recorded. Add the items that were issued to the tenant, if any.</p>}
            <div className="space-y-2">
              {keys.map((k, i) => (
                <div key={k.id} className="grid grid-cols-3 items-end gap-2 sm:grid-cols-[1fr_6rem_6rem_6rem_1fr_auto]" data-key-row>
                  <div className="col-span-3 sm:col-span-1">
                    <label className="block text-xs text-slate-600" htmlFor={`key-${k.id}`}>Item</label>
                    <input id={`key-${k.id}`} name={`key:${k.id}:name`} defaultValue={k.name} maxLength={80} placeholder="e.g. Main door key" className={small} />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600" htmlFor={`key-${k.id}-i`}>Issued</label>
                    <input id={`key-${k.id}-i`} name={`key:${k.id}:issued`} inputMode="numeric" value={k.issued} onChange={(e) => setKey(k.id, "issued", e.target.value)} placeholder="?" className={small} />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600" htmlFor={`key-${k.id}-r`}>Returned</label>
                    <input id={`key-${k.id}-r`} name={`key:${k.id}:returned`} inputMode="numeric" value={k.returned} onChange={(e) => setKey(k.id, "returned", e.target.value)} className={small} />
                  </div>
                  <div>
                    <span className="block text-xs text-slate-600">Outstanding</span>
                    <span className={`mt-1 block py-2 text-sm tabular-nums ${k.issued !== "" && Number(k.issued) - Number(k.returned || 0) > 0 ? "font-semibold text-amber-800" : ""}`}>
                      {k.issued === "" ? "—" : Math.max(0, Number(k.issued) - Number(k.returned || 0))}
                    </span>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="block text-xs text-slate-600" htmlFor={`key-${k.id}-n`}>Notes</label>
                    <input id={`key-${k.id}-n`} name={`key:${k.id}:notes`} defaultValue={k.notes} maxLength={300} className={small} />
                  </div>
                  {!lock && (
                    <button type="button" onClick={() => setKeys(keys.filter((x) => x.id !== k.id))} aria-label={`Remove item ${i + 1}`} className="inline-flex size-9 items-center justify-center rounded-lg border border-slate-300 text-slate-500 hover:bg-red-50 hover:text-red-700">
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {!lock && (
              <button type="button" onClick={() => setKeys([...keys, { id: Math.max(-1, ...keys.map((k) => k.id)) + 1, name: "", notes: "", issued: "", returned: "0" }])} className="mt-2 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
                <Plus className="size-4" aria-hidden /> Add key or access item
              </button>
            )}
            {keys.length > 0 && (
              <p className={`mt-2 text-sm ${outstanding > 0 ? "text-amber-800" : "text-muted"}`} data-outstanding-keys>
                {outstanding > 0 ? `${outstanding} item(s) not yet returned.` : "Nothing outstanding (where the number issued is known)."}
              </p>
            )}
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[auto_1fr] sm:items-center">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" name="handoverCompleted" defaultChecked={data.handover?.completed ?? false} className="size-4 rounded border-slate-300" /> Keys and property handed over
              </label>
              <input name="handoverNotes" defaultValue={data.handover?.notes ?? ""} maxLength={2000} placeholder="Handover notes (optional)" aria-label="Handover notes" className={bare} />
            </div>
          </Section>

          {/* H. Unit readiness and outstanding items */}
          <Section id="outstanding" title="Unit readiness and outstanding items" status={sections.outstanding} hint="Separate from occupancy: the unit becomes vacant after the move-out date whatever is outstanding. Nothing is opened automatically.">
            <div className="space-y-2 text-sm">
              <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[12rem_1fr]">
                <label className="flex items-center gap-2"><input type="checkbox" name="outMaintenance" checked={maintenance} onChange={(e) => setMaintenance(e.target.checked)} className="size-4 rounded border-slate-300" /> Maintenance required</label>
                {maintenance && <input name="outMaintenanceNote" defaultValue={out?.maintenanceNote ?? ""} maxLength={500} placeholder="What needs repair (optional)" aria-label="Maintenance description" className={bare} />}
              </div>
              <label className="flex items-center gap-2"><input type="checkbox" name="outCleaning" checked={cleaning} onChange={(e) => setCleaning(e.target.checked)} className="size-4 rounded border-slate-300" /> Cleaning required</label>
              <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[12rem_1fr]">
                <label className="flex items-center gap-2"><input type="checkbox" name="outOther" checked={other} onChange={(e) => setOther(e.target.checked)} className="size-4 rounded border-slate-300" /> Other outstanding item</label>
                {other && <input name="outOtherNote" defaultValue={out?.otherNote ?? ""} maxLength={500} placeholder="Describe it" aria-label="Other outstanding item" className={bare} />}
              </div>
            </div>
            {data.linkedWorkOrders.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm" data-linked-work-orders>
                {data.linkedWorkOrders.map((w) => (
                  <li key={w.id}><a href={`/maintenance/${w.id}`} className="text-primary-600 hover:underline">{w.number}</a> {w.title} <span className="text-xs text-muted">({w.status.toLowerCase().replace("_", " ")})</span></li>
                ))}
              </ul>
            )}
            {maintenance && workOrders && !readOnly && <WorkOrderControls unitWorkOrders={data.unitWorkOrders} />}
          </Section>
        </fieldset>
      </form>

      {/* Work-order forms (their fields sit in section H and join these through the form attribute). */}
      {workOrders && !readOnly && <WorkOrderForms open={workOrders.open} link={workOrders.link} />}

      {documents}

      {/* J. Final confirmation */}
      {final && !readOnly && (
        <section aria-labelledby="mo-final" className="rounded-[var(--radius-card)] border border-line bg-white px-5 py-4 shadow-[var(--shadow-card)]" data-final-section>
          <h2 id="mo-final" className="mb-3 text-sm font-semibold">Final confirmation</h2>
          <FormMessage state={state} />
          <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-2 text-sm lg:grid-cols-4" data-final-summary>
            {final.summary.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="truncate font-medium" title={v}>{v}</dd>
              </div>
            ))}
          </dl>
          {final.required.length > 0 && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">{final.required.join(" ")}</p>}
          {final.recommended.length > 0 && (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-final-warnings>
              <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" aria-hidden /> Not recorded (optional; finalising is still possible)</p>
              <ul className="mt-1 ml-5 list-disc">{final.recommended.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
          )}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextInput form={formId} label="Actual move-out date" name="actualDate" type="date" defaultValue={final.defaultDate} hint="The agreement ends on this date. A part month is not billed automatically." disabled={pending} />
            {final.canSetReadiness && (
              <Select key={readiness} form={formId} label="Unit readiness afterwards" name="readiness" defaultValue={readiness} placeholder="Leave unchanged" options={opts(READINESS)} disabled={pending} />
            )}
          </div>
          <div className="mt-4 flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>{final.cancel}</div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <button type="submit" form={formId} name="intent" value="save" disabled={pending} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60">
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {pending ? "Saving…" : "Save Move-Out"}
              </button>
              <button type="button" onClick={() => setConfirmOpen(true)} disabled={pending || final.required.length > 0} className="inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60">
                Finalize Move-Out
              </button>
            </div>
          </div>
          {final.required.length > 0 && <p className="mt-2 text-right text-xs text-muted">Record the reason and save to finalise.</p>}

          <dialog ref={ref} onClose={() => setConfirmOpen(false)} aria-labelledby="finalize-title" className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border border-line bg-white p-0 text-ink shadow-xl backdrop:bg-slate-900/40">
            <div className="sticky top-0 flex items-center justify-between border-b border-line bg-white px-5 py-3">
              <h2 id="finalize-title" className="text-base font-semibold">Finalize move-out</h2>
              <button type="button" onClick={() => setConfirmOpen(false)} aria-label="Close" className="rounded-md p-1 text-slate-500 hover:bg-slate-100"><X className="size-4" aria-hidden /></button>
            </div>
            <div className="space-y-3 px-5 py-4 text-sm">
              <p>Everything on the form is saved first, then the move-out is finalised, in one step.</p>
              <ul className="ml-5 list-disc space-y-0.5 text-xs text-slate-700">
                <li>Ends the rental agreement on the actual move-out date with the recorded reason (the existing End agreement rules; a month already billed must be fully credited first to end before it).</li>
                <li>Keeps the tenant, account, agreement, invoices, payments, credit notes, balance, documents and history.</li>
                <li>Does not refund or deduct the deposit, create an invoice or credit note, change payments or clear debt.</li>
                <li>Does not retire the unit; it becomes vacant after the move-out date.</li>
              </ul>
              <p className="flex items-center gap-1.5 text-xs font-medium text-ink"><CheckCircle2 className="size-3.5 text-primary-600" aria-hidden /> A finalised move-out cannot be changed or cancelled.</p>
              <label className="flex items-start gap-2">
                <input type="checkbox" form={formId} name="confirm" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 size-4 rounded border-slate-300" /> I have reviewed this move-out and want to end the agreement.
              </label>
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setConfirmOpen(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">Back to the form</button>
              <button type="submit" form={formId} name="intent" value="finalize" disabled={!sure || pending} className="inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60">
                Finalize Move-Out
              </button>
            </div>
          </dialog>
        </section>
      )}
    </>
  );
}

/** Work order fields shown in section H; they belong to the work-order forms below (form attribute). */
function WorkOrderControls({ unitWorkOrders }: { unitWorkOrders: Option[] }) {
  return (
    <div className="mt-3 grid grid-cols-1 gap-4 rounded-lg border border-line p-3 lg:grid-cols-2" data-work-order-controls>
      <div className="space-y-2">
        <p className="text-xs font-medium text-slate-600">Open a work order for this unit (only if you choose to)</p>
        <input form="mo-wo-open" name="woTitle" minLength={3} maxLength={120} placeholder="Title, e.g. Repair kitchen sink" aria-label="Work order title" className={bare} />
        <div className="flex gap-2">
          <select form="mo-wo-open" name="woPriority" defaultValue="MEDIUM" aria-label="Work order priority" className={bare}>
            {[["LOW", "Low"], ["MEDIUM", "Medium"], ["HIGH", "High"], ["URGENT", "Urgent"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button type="submit" form="mo-wo-open" className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">Open work order</button>
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-xs font-medium text-slate-600">Or link an existing work order of this unit</p>
        {unitWorkOrders.length ? (
          <div className="flex gap-2">
            <select form="mo-wo-link" name="workOrderId" defaultValue="" aria-label="Work order to link" className={bare}>
              <option value="">Choose a work order</option>
              {unitWorkOrders.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
            </select>
            <button type="submit" form="mo-wo-link" className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">Link</button>
          </div>
        ) : (
          <p className="text-sm text-muted">This unit has no other work orders to link.</p>
        )}
      </div>
    </div>
  );
}

function WorkOrderForms({ open, link }: { open: Action; link: Action }) {
  const [openState, openAction] = useActionState(open, undefined);
  const [linkState, linkAction] = useActionState(link, undefined);
  return (
    <div aria-live="polite">
      <form id="mo-wo-open" action={openAction} hidden />
      <form id="mo-wo-link" action={linkAction} hidden />
      {(openState || linkState) && (
        <div className="space-y-2" data-work-order-message>
          <FormMessage state={openState} />
          <FormMessage state={linkState} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- cancel (not finalised)

export function CancelMoveOutDialog({ action, summary, reasons }: { action: Action; summary: [string, string][]; reasons: Option[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (open && ref.current && !ref.current.open) ref.current.showModal();
    if (!open && ref.current?.open) ref.current.close();
  }, [open]);
  const ready = sure && !!reason && (reason !== "OTHER" || other.trim().length >= 3);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
        Cancel Move-Out
      </button>
      <dialog ref={ref} onClose={() => setOpen(false)} aria-labelledby="cancel-move-out-title" className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border border-line bg-white p-0 text-ink shadow-xl backdrop:bg-slate-900/40">
        <div className="sticky top-0 flex items-center justify-between border-b border-line bg-white px-5 py-3">
          <h2 id="cancel-move-out-title" className="text-base font-semibold">Cancel move-out</h2>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-md p-1 text-slate-500 hover:bg-slate-100">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        {/* Always rendered (hidden while the dialog is closed), so the form also works before JavaScript loads. */}
        <ActionForm action={action} className="space-y-4 px-5 py-4">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2" data-cancel-summary>
            {summary.map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          <Select label="Reason for cancelling" name="reason" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Choose a reason" options={reasons} />
          {reason === "OTHER" && <TextInput label="Describe the reason" name="reasonOther" required minLength={3} maxLength={300} value={other} onChange={(e) => setOther(e.target.value)} />}
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <p className="font-medium text-ink">What cancelling does</p>
            <ul className="mt-1 ml-5 list-disc space-y-0.5">
              <li>Marks this move-out Cancelled and keeps it read-only, with its notice, inspection, readings, handover, review, documents and work orders.</li>
              <li>Does not end or change the agreement: the tenant stays, and billing continues as before.</li>
              <li>Changes no invoice, payment, credit note or balance, and not the unit&apos;s occupancy.</li>
              <li>Cannot be undone. If the tenant is still leaving, start a new move-out from the agreement.</li>
            </ul>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="confirm" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 size-4 rounded border-slate-300" /> I want to cancel this move-out.
          </label>
          <div className="flex flex-col-reverse gap-2 border-t border-line pt-3 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">Keep the move-out</button>
            <SubmitButton variant="danger" disabled={!ready}>Cancel Move-Out</SubmitButton>
          </div>
        </ActionForm>
      </dialog>
    </>
  );
}
