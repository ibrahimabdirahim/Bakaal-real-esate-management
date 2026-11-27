import { propertyTitle } from "@/lib/report-doc";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight, FileBarChart, Info } from "lucide-react";
import { PropertyMark } from "@/components/property-mark";
import { propertyIdentity } from "@/server/properties/identity";
import { requireActor } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { findBuilding } from "@/server/services/common";
import { dashboard } from "@/server/services/reports";
import { COLLECTION_FILTERS, EXPENSE_STATUS_FILTERS, REPORT_CATEGORIES, REPORT_DEFS, REPORT_LINKS, reportFilterOptions, runReport, type FilterKey, type ReportCategory, type ReportKey } from "@/server/reports/catalog";
import { AGEING_BUCKETS } from "@/server/ledger";
import { Notice, PageHeader } from "@/components/ui";
import { formatCell, formatSummary, type ReportSection } from "@/lib/report-doc";
import { formatDate, monthStart, todayISO } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { EXPENSE_CATEGORY_LABELS } from "../expenses/labels";
import { ReportFilters, type FilterField } from "./report-filters";
import { ReportPicker } from "./report-picker";

export const metadata = { title: "Reports" };

const ROWS_SHOWN = 200;
/** Revenue reports select invoices by billing period (see src/server/reports/revenue.ts). */
const REVENUE_KEYS = new Set(["revenue", "managementfees", "water", "garbage"]);

/**
 * Reports (F55; workspace 2026-11-23): an overview from the dashboard figures, the reports by category,
 * and one workspace — filters, Generate Report, the results, and the PDF and Excel exports, which come
 * from the same calculation (runReport) as the screen, so they always agree.
 */
export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const visible = REPORT_DEFS.filter((d) => can(actor.role, d.permission));
  const links = REPORT_LINKS.filter((l) => l.permission.some((p) => can(actor.role, p)));
  // A role with no report gets no Reports page (as before the 2026-11-23 redesign; the sidebar agrees).
  if (!visible.length) redirect("/no-access");
  const def = visible.find((d) => d.key === sp.report) ?? visible[0];
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const today = todayISO();
  const showAll = sp.all === "1";

  // Filter fields for the selected report, with defaults shown (the current month, today, this year).
  const options = def ? await reportFilterOptions(actor) : { parties: [], units: [] };
  const defaults: Partial<Record<FilterKey, string>> = { from: monthStart(today), to: today, asOf: today, year: today.slice(0, 4), years: "3", status: "COSTS" };
  const applied = def ? Object.fromEntries(def.filters.map((f) => [f, str(f) || defaults[f] || ""])) : {};
  const FIELD: Record<FilterKey, FilterField> = {
    partyId: { name: "partyId", label: "Tenant / account", type: "select", options: options.parties, placeholder: def?.key === "tenant" ? "Choose an account" : "All accounts", required: def?.key === "tenant" },
    unitId: { name: "unitId", label: "Unit", type: "select", options: def?.key === "expenses" ? [{ value: "BUILDING", label: "Building-wide (no unit)" }, ...options.units] : options.units, placeholder: def?.key === "property" ? "Choose a unit" : "All units", required: def?.key === "property" },
    from: { name: "from", label: REVENUE_KEYS.has(def?.key ?? "") ? "Billing period from" : "Start date", type: "date", required: true },
    to: { name: "to", label: REVENUE_KEYS.has(def?.key ?? "") ? "Billing period to" : "End date", type: "date", required: true },
    asOf: { name: "asOf", label: "As at date", type: "date", required: true },
    year: { name: "year", label: def?.key === "year" ? "Last year shown" : "Year", type: "number", min: 2000, max: 2100, required: true },
    years: { name: "years", label: "Number of years", type: "number", min: 2, max: 10 },
    category: { name: "category", label: "Category", type: "select", options: Object.entries(EXPENSE_CATEGORY_LABELS).filter(([v]) => v !== "SALARIES" || can(actor.role, "salary.view")).map(([value, label]) => ({ value, label })), placeholder: "All categories" },
    status: { name: "status", label: "Status", type: "select", options: Object.entries(EXPENSE_STATUS_FILTERS).filter(([v]) => v !== "COSTS").map(([value, label]) => ({ value, label })), placeholder: EXPENSE_STATUS_FILTERS.COSTS },
    bucket: { name: "bucket", label: "Days overdue", type: "select", options: AGEING_BUCKETS.map((b) => ({ value: b, label: b })), placeholder: "All" },
    collection: { name: "collection", label: "Collection status", type: "select", options: Object.entries(COLLECTION_FILTERS).map(([value, label]) => ({ value, label })), placeholder: "All" },
  };
  // "status" uses an empty value for the default (costs): keep the select and the URL in step.
  if (def?.key === "expenses" && applied.status === "COSTS") applied.status = "";
  const fields = def ? def.filters.map((f) => FIELD[f]) : [];
  const ran = sp.run === "1" || def?.filters.every((f) => !FIELD[f].required || (f !== "partyId" && f !== "unitId"));
  const [result, building, overview] = await Promise.all([
    def && ran ? runReport(actor, def.key as ReportKey, applied) : Promise.resolve(null),
    findBuilding(actor),
    can(actor.role, "dashboard.view") ? dashboard(actor, "month") : Promise.resolve(null),
  ]);
  const query = new URLSearchParams({ report: def?.key ?? "", ...Object.fromEntries(Object.entries(applied).filter(([, v]) => v)) }).toString();
  const money = can(actor.role, "reports.financial") ? overview?.money : null;
  const showOccupancy = !!overview && can(actor.role, "units.view");
  const metricCount = (money ? 3 : 0) + (showOccupancy ? 1 : 0);
  const COLS: Record<number, string> = { 1: "sm:grid-cols-1", 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" };
  // Whose data: the selected property, or the portfolio (name, code, image from the database).
  const context = await propertyIdentity(actor);

  // The navigation: each category's reports and record pages the role may open.
  const groups = (Object.keys(REPORT_CATEGORIES) as ReportCategory[])
    .map((c) => ({
      key: c,
      label: REPORT_CATEGORIES[c],
      reports: visible.filter((d) => d.category === c),
      links: links.filter((l) => l.category === c),
    }))
    .filter((g) => g.reports.length + g.links.length > 0);

  const portfolio = context.scope === "PORTFOLIO";
  const contextLabel = portfolio ? `All properties (${context.count ?? 0})` : `${context.code ? `${context.code} · ` : ""}${context.name}`;
  const selectedLinkClass = "border-primary-600 bg-primary-50 font-medium text-primary-700";
  const linkClass = "border-transparent text-slate-700 hover:bg-surface hover:text-ink";

  return (
    // data-wide-page: this page may use more of a wide screen (report tables); see globals.css.
    <div data-wide-page>
      <PageHeader title="Reports" description="Financial, property and management reports, calculated from the source records each time they are generated." />

      {/* Whose data the reports cover: the selected property, or the portfolio (from the database). */}
      <div className="-mt-2 mb-5 flex flex-wrap items-center gap-3 text-sm" data-report-context={portfolio ? "portfolio" : (context.code ?? context.id ?? "")}>
        {portfolio || !context.id ? <PropertyMark portfolio size="sm" /> : <PropertyMark property={{ id: context.id, name: context.name, code: context.code, logoSha256: context.logoSha256 }} size="sm" />}
        <p className="min-w-0 text-muted">
          {portfolio ? "Portfolio reporting: " : "Reporting for "}
          <b className="text-ink">{contextLabel}</b>
          {portfolio ? " — every property you can access; rows show their property where a row belongs to one." : "."}
        </p>
      </div>

      {overview && metricCount > 0 && (
        <section aria-label="Overview" className="mb-6 overflow-hidden rounded-[var(--radius-card)] border border-line bg-white shadow-[var(--shadow-card)]" data-reports-overview>
          <p className="border-b border-line px-5 py-2 text-xs text-muted">
            {`${portfolio ? "Portfolio" : context.name} · ${formatDate(monthStart(today))} – ${formatDate(today)} (month to date) and today, from the same figures as the dashboard`}
          </p>
          <div className={`grid grid-cols-2 divide-line sm:divide-x ${COLS[metricCount]}`}>
            {money && (
              <>
                <Metric label="Billed this month" value={formatMoney(money.billed)} note={`Rent ${formatMoney(money.rentBilled)} · by billing month`} />
                <Metric label="Received this month" value={formatMoney(money.collected)} note="Verified payments, less reversals" />
                <Metric label="Outstanding now" value={formatMoney(money.outstanding)} note="Unpaid on issued invoices" />
              </>
            )}
            {showOccupancy && (
              <Metric label="Occupancy today" value={overview.totalUnits ? `${Math.round((overview.occupied / overview.totalUnits) * 1000) / 10}%` : "—"} note={`${overview.occupied} of ${overview.totalUnits} units to let or hold occupied`} />
            )}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-[13.5rem_minmax(0,1fr)] xl:grid-cols-[15.5rem_minmax(0,1fr)]">
        <nav aria-label="Reports" className="hidden h-fit rounded-[var(--radius-card)] border border-line bg-white py-3 shadow-[var(--shadow-card)] md:sticky md:top-20 md:block" data-report-list>
          {groups.map((g, gi) => (
            <div key={g.key} className={gi > 0 ? "mt-3 border-t border-line pt-3" : ""}>
              <p className="mb-1 px-4 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{g.label}</p>
              <ul>
                {g.reports.map((d) => (
                  <li key={d.key}>
                    <Link
                      href={`/reports?report=${d.key}`}
                      aria-current={d.key === def?.key ? "page" : undefined}
                      className={`block border-l-[3px] px-[13px] py-1.5 text-sm leading-snug ${d.key === def?.key ? selectedLinkClass : linkClass}`}
                    >{d.label}</Link>
                  </li>
                ))}
                {g.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className={`flex items-center justify-between gap-2 border-l-[3px] px-[13px] py-1.5 text-sm leading-snug ${linkClass}`} title={`${l.description} (opens its page)`}>
                      {l.label}
                      <ArrowUpRight className="size-3.5 shrink-0 text-slate-400" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="min-w-0 space-y-4">
          <ReportPicker
            current={def ? `/reports?report=${def.key}` : ""}
            groups={groups.map((g) => ({ label: g.label, items: [...g.reports.map((d) => ({ value: `/reports?report=${d.key}`, label: d.label })), ...g.links.map((l) => ({ value: l.href, label: `${l.label} (opens its page)` }))] }))}
          />
          {!def ? (
            <Notice tone="blue">Your role can open the record pages listed with the reports.</Notice>
          ) : (
            <section className="rounded-[var(--radius-card)] border border-line bg-white shadow-[var(--shadow-card)]" aria-labelledby="report-title" data-report-workspace={def.key}>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold tracking-wide text-primary-700 uppercase">{REPORT_CATEGORIES[def.category]}</p>
                  <h2 id="report-title" className="mt-0.5 text-xl font-semibold text-ink">{def.label}</h2>
                  <p className="mt-0.5 max-w-3xl text-sm text-muted">{def.description}</p>
                </div>
                <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-medium ${portfolio ? "bg-slate-100 text-slate-700" : "bg-primary-50 text-primary-700"}`}>{portfolio ? "All properties" : contextLabel}</span>
              </div>
              <div className="border-b border-line bg-surface/40 px-5 py-4 sm:px-6">
                <ReportFilters key={query} report={def.key} fields={fields} applied={applied} downloadQuery={query} canDownload={!!result && "doc" in result} />
              </div>
              <div className="px-5 py-5 sm:px-6">
                {!result ? (
                  <div className="flex flex-col items-center gap-2 py-8 text-center" data-report-empty>
                    <FileBarChart className="size-8 text-slate-300" aria-hidden />
                    <p className="text-sm text-muted">Choose the filters and Generate Report.</p>
                  </div>
                ) : "error" in result ? (
                  <Notice tone="red">{result.error}</Notice>
                ) : "needs" in result ? (
                  <div className="flex items-start gap-3 rounded-lg border border-primary-100 bg-primary-50/60 px-4 py-3 text-sm text-primary-900" data-report-needs>
                    <Info className="mt-0.5 size-4 shrink-0 text-primary-600" aria-hidden />
                    <p>{result.needs}</p>
                  </div>
                ) : (
                  <div className="space-y-6" data-report-results={def.key}>
                    <header className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <p className="text-base font-semibold text-ink">{result.doc.title}</p>
                        <p className="text-sm text-slate-700" data-report-period>{result.doc.period}</p>
                      </div>
                      <dl className="text-xs text-muted sm:text-right">
                        <div><dt className="inline">{portfolio ? "Portfolio: " : "Property: "}</dt><dd className="inline">{result.doc.property ? propertyTitle(result.doc.property) : (building?.name ?? "—")}</dd></div>
                        <div><dt className="inline">Generated: </dt><dd className="inline">{result.doc.generatedAt}</dd></div>
                      </dl>
                    </header>
                    {/* The applied filters, leaving out any that only repeat the period shown above. */}
                    {result.doc.filters.some(([, v]) => !result.doc.period.includes(v)) && (
                      <ul className="flex flex-wrap gap-2 text-xs" data-report-filters-applied>
                        {result.doc.filters.filter(([, v]) => !result.doc.period.includes(v)).map(([k, v]) => (
                          <li key={k} className="rounded-full bg-surface px-2.5 py-1 text-slate-700"><span className="font-medium">{k}:</span> {v}</li>
                        ))}
                      </ul>
                    )}
                    {result.doc.summary.length > 0 && (
                      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border border-line bg-surface/40 px-4 py-4 sm:grid-cols-3 xl:grid-cols-5" data-report-summary>
                        {result.doc.summary.map((s) => (
                          <div key={s.label} className="min-w-0">
                            <dt className="text-xs text-muted">{s.label}</dt>
                            <dd className="mt-0.5 text-base font-semibold text-navy-900 tabular-nums">{formatSummary(s.value, s.type)}</dd>
                            {s.note && <dd className="text-[11px] leading-snug text-muted">{s.note}</dd>}
                          </div>
                        ))}
                      </dl>
                    )}
                    {result.doc.sections.map((s) => <SectionTable key={s.title} s={s} showAll={showAll} allHref={`/reports?${query}&run=1&all=1`} />)}
                    {result.doc.notes.map((n) => <p key={n} className="text-xs text-muted">{n}</p>)}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="border-b border-line px-5 py-4 sm:border-b-0" data-metric={label}>
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold text-navy-900 tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-muted">{note}</p>
    </div>
  );
}

function SectionTable({ s, showAll, allHref }: { s: ReportSection; showAll: boolean; allHref: string }) {
  const rows = showAll ? s.rows : s.rows.slice(0, ROWS_SHOWN);
  const num = (t: string) => t === "money" || t === "number" || t === "percent";
  // The link sits on the column marked for it (the invoice number, BBR-003); otherwise on the record's own
  // first column (after a portfolio report's Property column).
  const marked = s.columns.findIndex((c) => c.link);
  const linkCol = marked >= 0 ? marked : s.columns[0]?.key === "_property" ? 1 : 0;
  // Numbers, dates and identifiers stay on one line; descriptive text may wrap.
  const cellClass = (c: ReportSection["columns"][number]) => (num(c.type) ? "text-right whitespace-nowrap tabular-nums" : c.type === "date" || c.nowrap ? "whitespace-nowrap" : "");
  // The marked link column (the invoice number) stays pinned at the left while a wide table scrolls, so every
  // amount can still be read against its invoice on a phone (BBR-002). Solid backgrounds hide what scrolls under it.
  const pin = (c: ReportSection["columns"][number], bg: string) => (c.link ? `sticky left-0 z-[1] ${bg} shadow-[1px_0_0_var(--color-line)]` : "");
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-ink">{s.title}</h3>
      {s.rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{s.empty}</p>
      ) : (
        <>
          {/* BBR-002: the table scrolls sideways inside its own frame (shadows mark hidden columns); never the page. */}
          {s.columns.length > 5 && (
            <p className="mb-1.5 text-[11px] text-muted lg:hidden" data-table-scroll-hint>
              {`${s.columns.length} columns: scroll the table sideways to see them all.`}
            </p>
          )}
          <div className="scroll-shadow-x max-w-full overflow-x-auto overscroll-x-contain rounded-lg border border-line" role="region" aria-label={`${s.title} (scrolls sideways)`} tabIndex={0} data-report-table-scroll>
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs text-muted">
                <tr>
                  {s.columns.map((c) => (
                    <th key={c.key} scope="col" className={`px-2.5 py-2 font-medium whitespace-nowrap sm:px-3 ${num(c.type) ? "text-right" : ""} ${pin(c, "bg-surface")}`}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r, i) => (
                  <tr key={i} className="hover:bg-surface/40">
                    {s.columns.map((c, j) => {
                      const text = formatCell(r[c.key] ?? null, c.type);
                      return (
                        <td key={c.key} className={`px-2.5 py-2 sm:px-3 ${cellClass(c)} ${pin(c, "bg-white")}`}>
                          {j === linkCol && typeof r._href === "string" ? <Link href={r._href} className="text-primary-600 hover:underline" data-row-link>{text}</Link> : text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              {s.totals && (
                <tfoot className="border-t-2 border-line bg-surface/60 font-semibold">
                  <tr>
                    {s.columns.map((c) => (
                      <td key={c.key} className={`px-2.5 py-2 sm:px-3 ${cellClass(c)} ${pin(c, "bg-surface")}`}>{s.totals![c.key] == null ? "" : formatCell(s.totals![c.key] ?? null, c.type)}</td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
      {s.rows.length > rows.length && (
        <p className="mt-2 text-xs text-muted">
          {`Showing ${rows.length} of ${s.rows.length} rows. `}
          <Link href={allHref} className="text-primary-600 hover:underline">Show all</Link> — the exports always include every row.
        </p>
      )}
      {s.note && <p className="mt-2 text-xs text-muted">{s.note}</p>}
    </section>
  );
}
