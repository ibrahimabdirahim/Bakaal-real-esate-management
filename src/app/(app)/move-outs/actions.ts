"use server";

import { finish, runAction, type ActionState } from "@/server/action";
import { BusinessError } from "@/server/auth/actor";
import { cancelMoveOut, linkMoveOutWorkOrder, openMoveOutWorkOrder, saveMoveOutForm, setUnitReadiness, startMoveOut, type MeterReadingInput } from "@/server/services/move-out";
import { INSPECTION_AREAS } from "@/lib/move-out";

const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
const opt = (form: FormData, k: string) => str(form, k) || null;
const on = (form: FormData, k: string) => form.get(k) === "on";
/** Row numbers used by a dynamic list of fields named prefix:<n>:field. */
const rows = (form: FormData, prefix: string) => [...new Set([...form.keys()].map((k) => k.match(new RegExp(`^${prefix}:(\\d+):`))?.[1]).filter((x): x is string => !!x))].sort((a, b) => Number(a) - Number(b));
const whole = (v: string, label: string) => {
  if (!v) return null;
  if (!/^\d{1,3}$/.test(v)) throw new BusinessError(`${label} must be a whole number.`);
  return Number(v);
};
const yesNo = (form: FormData, k: string) => (form.get(k) === "yes" ? true : form.get(k) === "no" ? false : null);

/** Initiate Move-Out (from the rental agreement page): opens the move-out, existing or new. */
export async function startMoveOutAction(agreementId: string, _: ActionState): Promise<ActionState> {
  let id = "";
  const state = await runAction(async (actor) => {
    id = (await startMoveOut(actor, agreementId)).id;
  });
  if (!id) return state;
  finish(`/move-outs/${id}`);
}

/** The single move-out form (2026-11-23), read field by field; every value is checked again by the service. */
function readMoveOutForm(form: FormData) {
  const items = INSPECTION_AREAS.GENERAL.items.map((item) => ({ area: "GENERAL" as const, item, condition: opt(form, `cond:GENERAL:${item}`), notes: opt(form, `note:GENERAL:${item}`) })).filter((i) => i.condition || i.notes);
  const damageFound = yesNo(form, "damageFound");
  const damages = damageFound
    ? rows(form, "dmg")
        .map((n) => ({
          item: str(form, `dmg:${n}:location`),
          description: str(form, `dmg:${n}:description`),
          notes: opt(form, `dmg:${n}:notes`),
          // Kept from earlier records (not shown on the form).
          severity: str(form, `dmg:${n}:severity`) || "MINOR",
          action: opt(form, `dmg:${n}:action`),
          maintenance: on(form, `dmg:${n}:maintenance`),
          evidenceIds: form.getAll(`dmg:${n}:evidence`).map(String),
        }))
        .filter((d) => d.item || d.description || d.notes)
    : [];
  const meterReadings: MeterReadingInput[] = rows(form, "meter")
    .map((n) => ({ meterType: str(form, `meter:${n}:type`), meterRef: opt(form, `meter:${n}:ref`), reading: str(form, `meter:${n}:reading`), readingDate: str(form, `meter:${n}:date`), notes: null }))
    .filter((r) => r.reading);
  const keys = rows(form, "key")
    .map((n) => ({ name: str(form, `key:${n}:name`), issued: whole(str(form, `key:${n}:issued`), "Quantity issued"), returned: whole(str(form, `key:${n}:returned`), "Quantity returned") ?? 0, notes: opt(form, `key:${n}:notes`) }))
    .filter((k) => k.name || k.issued != null || k.returned > 0);
  return {
    notice: { noticeDate: opt(form, "noticeDate"), expectedDate: opt(form, "expectedDate"), reason: opt(form, "reason"), reasonOther: opt(form, "reasonOther"), notes: opt(form, "notes") },
    inspection: {
      completed: form.get("inspectionCompleted") === "yes",
      notes: opt(form, "inspectionSummary"),
      items,
      damageFound,
      damages,
      outstanding: { maintenance: on(form, "outMaintenance"), maintenanceNote: opt(form, "outMaintenanceNote"), cleaning: on(form, "outCleaning"), other: on(form, "outOther"), otherNote: opt(form, "outOtherNote") },
    },
    handover: { keys, completed: on(form, "handoverCompleted"), notes: opt(form, "handoverNotes") },
    meterReadings,
  };
}

/** Save Move-Out, or (intent=finalize, confirmed) save and finalise in one transaction. */
export async function saveMoveOutFormAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const finalize = form.get("intent") === "finalize";
  let finalized = false;
  const state = await runAction(async (actor) => {
    if (finalize && form.get("confirm") !== "on") throw new BusinessError("Tick the confirmation to finalise the move-out.");
    const input = readMoveOutForm(form);
    const r = await saveMoveOutForm(actor, id, input, finalize ? { actualDate: str(form, "actualDate"), readiness: opt(form, "readiness") } : undefined);
    finalized = r.finalized;
    return `Move-out saved${r.readings ? `; ${r.readings} meter reading(s) recorded` : ""}. The agreement is unchanged until the move-out is finalised.`;
  }, form);
  if (!finalized) return state;
  finish(`/move-outs/${id}?finalized=1`);
}

export async function openWorkOrderAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    const w = await openMoveOutWorkOrder(actor, id, { title: str(form, "woTitle"), description: opt(form, "woDescription"), priority: (str(form, "woPriority") || "MEDIUM") as "MEDIUM" });
    return `Work order ${w.number} opened for the unit and linked to this move-out.`;
  }, form);
}

export async function linkWorkOrderAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    const workOrderId = str(form, "workOrderId");
    if (!workOrderId) throw new BusinessError("Choose the work order to link.");
    await linkMoveOutWorkOrder(actor, id, workOrderId);
    return "Work order linked to this move-out.";
  }, form);
}

/** Cancel Move-Out (not finalised): kept, read-only; the agreement and money are unchanged. */
export async function cancelMoveOutAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  let done = false;
  const state = await runAction(async (actor) => {
    if (form.get("confirm") !== "on") throw new BusinessError("Tick the confirmation to cancel the move-out.");
    await cancelMoveOut(actor, id, { reason: opt(form, "reason"), reasonOther: opt(form, "reasonOther") });
    done = true;
  }, form);
  if (!done) return state;
  finish(`/move-outs/${id}?cancelled=1`);
}

/** Unit readiness (unit page). */
export async function setUnitReadinessAction(unitId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async (actor) => {
    await setUnitReadiness(actor, unitId, opt(form, "readiness"));
    return "Unit readiness saved.";
  }, form);
}
