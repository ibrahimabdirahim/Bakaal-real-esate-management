import { OtherPropertyNotice } from "@/components/other-property-notice";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DoorOpen } from "lucide-react";
import { requirePage } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { getMoveOut } from "@/server/services/move-out";
import { cents } from "@/server/services/common";
import { DocumentsCard } from "../../documents/documents-card";
import { Badge, Card, Money, Notice, PageHeader } from "@/components/ui";
import { formatDate, formatDateTime, fromDbDate, optionalFromDbDate, todayISO } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import {
  AGREEMENT_DISPLAY_LABELS,
  CANCEL_REASONS,
  METER_TYPES,
  MOVE_OUT_STATUS_LABELS,
  READINESS,
  agreementDisplayStatus,
  cancelReasonText,
  finalChecklist,
  outstandingKeys,
  reasonText,
  type Handover,
  type Inspection,
  type MeterType,
} from "@/lib/move-out";
import type { DocumentCategoryName } from "@/lib/documents";
import { CancelMoveOutDialog, MoveOutForm } from "./forms";
import { cancelMoveOutAction, linkWorkOrderAction, openWorkOrderAction, saveMoveOutFormAction } from "../actions";

/**
 * The upload slots of the form, kept short. The other move-out categories (inspection and handover
 * reports, correspondence, financial settlement) stay valid and show on documents already attached;
 * a new one of those is attached as Other.
 */
const SLOTS: { category: DocumentCategoryName; hint?: string }[] = [
  { category: "MOVE_OUT_NOTICE", hint: "The tenant's written notice." },
  { category: "INSPECTION_PHOTO", hint: "Photos of the unit's condition; link them to a damage above after attaching." },
  { category: "DAMAGE_EVIDENCE", hint: "Photos or reports of damage." },
  { category: "METER_EVIDENCE", hint: "A photo of each meter showing the final reading." },
  { category: "KEY_HANDOVER", hint: "A signed key return form." },
  { category: "OTHER", hint: "Anything else (correspondence, reports, settlement papers)." },
];

/** A label and a value (read-only facts from the records). */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words text-ink">{children}</dd>
    </div>
  );
}

/**
 * Tenant Move-Out (single form, 2026-11-23): the records already held (tenant, unit, agreement, money) are
 * shown read-only; staff record the departure on one form and finalise it at the bottom.
 */
export default async function MoveOutPage({ params, searchParams }: PageProps<"/move-outs/[id]">) {
  const actor = await requirePage("agreements.view");
  const { id } = await params;
  const sp = await searchParams;
  const data = await getMoveOut(actor, id);
  if (!data) notFound();
  const { moveOut: m, progress, documents, names, readings, workOrders, unitWorkOrders, lastBilled, finance, history, unitMeters, earlierReview } = data;
  const today = todayISO();
  const done = m.status === "COMPLETED";
  const cancelled = m.status === "CANCELLED";
  const closed = done || cancelled;
  const manage = can(actor.role, "agreements.manage") && !closed;
  const { required, recommended, sections } = finalChecklist(progress);
  const a = m.agreement;
  const display = agreementDisplayStatus({ status: a.status, endDate: optionalFromDbDate(a.endDate) }, today);
  const reason = reasonText(m.reason, m.reasonOther);
  const inspection = (m.inspection as Inspection | null) ?? null;
  const handover = (m.handover as Handover | null) ?? null;
  const name = (uid: string | null) => (uid ? (names.get(uid) ?? "Unknown user") : "—");
  const billedMonth = lastBilled ? `${formatDate(lastBilled.periodStart)} – ${formatDate(lastBilled.periodEnd)}` : "No month billed yet";
  const statusBadge = done ? <Badge tone="green">Move-out completed</Badge> : cancelled ? <Badge tone="slate">Move-out cancelled</Badge> : <Badge tone="blue">Move-out in progress</Badge>;
  const agreementTone = display === "ACTIVE" ? "green" : display === "SCHEDULED_TO_END" ? "amber" : display === "CANCELLED" ? "red" : "slate";

  return (
    <>
      <OtherPropertyNotice actor={actor} propertyId={m.unit.buildingId} path={`/move-outs/${id}`} />
      <PageHeader icon={DoorOpen} title="Tenant Move-Out" back={{ href: `/agreements/${a.id}`, label: "Rental agreement" }} description="Record the tenant's departure on one form; existing records are shown read-only." />

      {sp.finalized === "1" && done && (
        <div className="mb-4">
          <Notice tone="green">Move-out finalised. The agreement ends on {formatDate(optionalFromDbDate(m.actualDate))}; the account, invoices, payments and balance are unchanged.</Notice>
        </div>
      )}
      {sp.cancelled === "1" && cancelled && (
        <div className="mb-4">
          <Notice tone="green">
            Move-out cancelled. The agreement, account, invoices, payments and balance are unchanged. If the tenant is still leaving,{" "}
            <Link href={`/agreements/${a.id}#move-out`} className="font-medium underline">start a new move-out from the agreement</Link>.
          </Notice>
        </div>
      )}
      {cancelled && (
        <div className="mb-4" data-move-out-cancelled>
          <Notice tone="red">
            {`Move-out cancelled${m.cancelledAt ? ` on ${formatDateTime(m.cancelledAt)}` : ""} by ${name(m.cancelledById)}: ${cancelReasonText(m.cancelReason, m.cancelReasonOther) ?? "—"}. `}
            The agreement was not ended and nothing was charged or refunded; this record is kept as it was.
          </Notice>
        </div>
      )}
      {done && (
        <div className="mb-4" data-move-out-completed>
          <Notice tone="blue">{`Finalised ${m.completedAt ? formatDateTime(m.completedAt) : ""} by ${name(m.completedById)}: moved out ${formatDate(optionalFromDbDate(m.actualDate))}, reason “${reason ?? "—"}”. Unit readiness: ${m.unit.readiness ? READINESS[m.unit.readiness] : "not recorded"}. This record can no longer be changed.`}</Notice>
        </div>
      )}

      {/* A + B: what the system already holds (read-only) */}
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-[var(--radius-card)] border border-line bg-white px-5 py-4 shadow-[var(--shadow-card)]" aria-label="Tenant, unit and agreement" data-move-out-summary>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-lg font-semibold text-ink">
                <Link href={`/accounts/${m.partyId}`} className="hover:text-primary-600 hover:underline">{m.party.displayName}</Link>
              </p>
              <p className="text-sm text-muted">
                <Link href={`/units/${m.unitId}`} className="hover:text-primary-600 hover:underline">Unit {m.unit.unitNumber}</Link>
                {m.unit.unitType ? ` · ${m.unit.unitType}` : ""} · {m.unit.building.name}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {statusBadge}
              <Badge tone={agreementTone}>{`Agreement: ${AGREEMENT_DISPLAY_LABELS[display]}`}</Badge>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            <Fact label="Agreement reference">
              <Link href={`/agreements/${a.id}`} className="text-primary-600 hover:underline">{a.reference ?? "Open the agreement"}</Link>
            </Fact>
            <Fact label="Agreement start">{formatDate(fromDbDate(a.startDate))}</Fact>
            <Fact label="Agreement end">{a.endDate ? formatDate(fromDbDate(a.endDate)) : "Open-ended"}</Fact>
            <Fact label="Monthly rent"><Money cents={cents(a.rentAmount)} /></Fact>
            <Fact label="Deposit agreed">{a.depositAmount == null ? "Not recorded" : <Money cents={cents(a.depositAmount)} />}</Fact>
            <Fact label="Deposit received">Not recorded in the system</Fact>
            <Fact label="Move-out started">{`${formatDate(todayISO(m.createdAt))} by ${name(m.initiatedById)}`}</Fact>
            <Fact label="Unit readiness">{m.unit.readiness ? READINESS[m.unit.readiness] : "Not recorded"}</Fact>
          </dl>
        </section>

        <section className="rounded-[var(--radius-card)] border border-line bg-white px-5 py-4 shadow-[var(--shadow-card)]" aria-label="Financial summary" data-finance-snapshot>
          <h2 className="mb-3 text-sm font-semibold">
            Financial summary <span className="font-normal text-muted">· read-only, from the account</span>
          </h2>
          {finance ? (
            <>
              <div className="mb-3 grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-line px-3 py-2">
                  <p className="text-xs text-muted">Outstanding balance</p>
                  <p className={`text-xl font-bold tabular-nums ${finance.outstanding > 0 ? "text-red-700" : "text-ink"}`} data-outstanding>{formatMoney(finance.outstanding)}</p>
                </div>
                <div className="rounded-lg border border-line px-3 py-2">
                  <p className="text-xs text-muted">Deposit agreed</p>
                  <p className="text-xl font-bold text-ink tabular-nums">{a.depositAmount == null ? "—" : formatMoney(cents(a.depositAmount)!)}</p>
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
                <Fact label="Invoiced (issued)">{formatMoney(finance.invoicesTotal)}</Fact>
                <Fact label="Credit notes">{formatMoney(finance.credited)}</Fact>
                <Fact label="Payments verified">{formatMoney(finance.paymentsTotal)}</Fact>
                <Fact label="Unallocated payments">{formatMoney(finance.unallocated)}</Fact>
                <Fact label="Open invoices">{String(finance.openInvoices)}</Fact>
                <Fact label="Last billed month">{billedMonth}</Fact>
              </dl>
              <p className="mt-3 text-xs text-muted">
                The deposit is an agreed term only (not invoiced, and its receipt is not recorded). Moving out never refunds or deducts it, creates an invoice or credit note, or changes the balance.{" "}
                <Link href={`/accounts/${m.partyId}?tab=statement`} className="text-primary-600 hover:underline">Account statement</Link>
              </p>
              {earlierReview && (
                <details className="mt-2 text-xs" data-earlier-review>
                  <summary className="cursor-pointer text-muted">Financial review recorded earlier (kept as recorded)</summary>
                  <p className="mt-1 text-slate-700">
                    {[
                      earlierReview.depositReceived && `Deposit received (as noted): KES ${earlierReview.depositReceived}`,
                      earlierReview.proposedRefund && `proposed refund KES ${earlierReview.proposedRefund}`,
                      earlierReview.proposedDeductions && `proposed deductions KES ${earlierReview.proposedDeductions}`,
                      earlierReview.deductionReason,
                      earlierReview.depositNotes,
                      earlierReview.notes,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "No details."}
                  </p>
                </details>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">Your role does not show account balances. Monthly rent and the agreed deposit are shown with the agreement.</p>
          )}
        </section>
      </div>

      <div className="space-y-4">
        <MoveOutForm
          formId="move-out-form"
          action={saveMoveOutFormAction.bind(null, m.id)}
          readOnly={!manage}
          sections={sections}
          data={{
            notice: { noticeDate: optionalFromDbDate(m.noticeDate) ?? "", expectedDate: optionalFromDbDate(m.expectedDate) ?? "", reason: m.reason ?? "", reasonOther: m.reasonOther ?? "", notes: m.notes ?? "" },
            inspection,
            handover,
            unitMeters,
            readingsCount: readings.length,
            evidence: documents.filter((d) => d.category === "INSPECTION_PHOTO" || d.category === "DAMAGE_EVIDENCE").map((d) => ({ value: d.id, label: d.originalName })),
            linkedWorkOrders: workOrders.map((w) => ({ id: w.id, number: w.number, title: w.title, status: w.status })),
            unitWorkOrders: unitWorkOrders.map((w) => ({ value: w.id, label: `${w.number} · ${w.title}` })),
            today,
          }}
          workOrders={manage && can(actor.role, "workorders.manage") ? { open: openWorkOrderAction.bind(null, m.id), link: linkWorkOrderAction.bind(null, m.id) } : null}
          documents={
            <>
              {readings.length > 0 && (
                <Card title="Meter readings recorded on this move-out">
                  <table className="w-full text-sm" data-recorded-readings>
                    <thead>
                      <tr className="text-left text-xs text-muted">
                        <th className="py-1 font-medium">Meter</th>
                        <th className="font-medium">Reading</th>
                        <th className="font-medium">Date</th>
                        <th className="hidden font-medium sm:table-cell">Previous</th>
                        <th className="hidden font-medium sm:table-cell">Recorded by</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {readings.map((r) => (
                        <tr key={r.id}>
                          <td className="py-1.5">{`${METER_TYPES[r.meterType as MeterType] ?? r.meterType}${r.meterRef ? ` · ${r.meterRef}` : ""}`}</td>
                          <td className="tabular-nums">{r.reading.toString()}</td>
                          <td>{formatDate(fromDbDate(r.readingDate))}</td>
                          <td className="hidden tabular-nums sm:table-cell">{r.previous ? `${r.previous.reading} (${formatDate(r.previous.readingDate)})` : "—"}</td>
                          <td className="hidden sm:table-cell">{`${name(r.recordedById)} · ${formatDateTime(r.createdAt)}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              )}
              <DocumentsCard actor={actor} ownerType="MOVE_OUT" ownerId={m.id} title="Documents and photos (optional)" closed={cancelled} slots={SLOTS.map((s) => ({ ...s, multiple: true }))} />
            </>
          }
          final={
            manage
              ? {
                  required,
                  recommended,
                  defaultDate: optionalFromDbDate(m.expectedDate) ?? today,
                  canSetReadiness: can(actor.role, "units.manage"),
                  summary: [
                    ["Tenant", m.party.displayName],
                    ["Unit", m.unit.unitNumber],
                    ["Reason", reason ?? "Not recorded"],
                    ["Expected move-out", formatDate(optionalFromDbDate(m.expectedDate))],
                    ["Outstanding balance", finance ? formatMoney(finance.outstanding) : "Not shown for your role"],
                    ["Last billed month", billedMonth],
                    ["Keys not returned", handover ? String(outstandingKeys(handover)) : "None recorded"],
                    ["Meter readings", readings.length ? String(readings.length) : "None"],
                  ],
                  cancel: (
                    <CancelMoveOutDialog
                      action={cancelMoveOutAction.bind(null, m.id)}
                      reasons={Object.entries(CANCEL_REASONS).map(([value, label]) => ({ value, label }))}
                      summary={[
                        ["Tenant", m.party.displayName],
                        ["Unit", `${m.unit.unitNumber} · ${m.unit.building.name}`],
                        ["Agreement reference", a.reference ?? "—"],
                        ["Move-out status", MOVE_OUT_STATUS_LABELS[m.status]],
                        ["Notice received", formatDate(optionalFromDbDate(m.noticeDate))],
                        ["Expected move-out", formatDate(optionalFromDbDate(m.expectedDate))],
                        ["Started", `${formatDateTime(m.createdAt)} by ${name(m.initiatedById)}`],
                      ]}
                    />
                  ),
                }
              : null
          }
        />

        {!closed && !manage && <p className="text-sm text-muted">Only staff who manage agreements can change, finalise or cancel a move-out.</p>}

        <Card title="Move-out history">
          {history.length === 0 ? (
            <p className="text-sm text-muted">No changes recorded.</p>
          ) : (
            <ol className="space-y-2 text-sm" data-move-out-history>
              {history.map((h) => (
                <li key={h.id} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                  <span className="shrink-0 text-xs text-muted sm:w-40">{formatDateTime(h.occurredAt)}</span>
                  <span className="min-w-0">
                    {h.summary}
                    {h.actor ? <span className="text-xs text-muted">{` · ${h.actor}`}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {can(actor.role, "audit.view") && (
            <p className="mt-3 text-xs">
              <Link href={`/audit?entityType=MoveOut&entityId=${m.id}`} className="text-primary-600 hover:underline">Full audit log for this move-out</Link>
            </p>
          )}
        </Card>
      </div>
    </>
  );
}
