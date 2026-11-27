import { getActor } from "@/server/auth/session";
import { PermissionError, PropertyAccessError } from "@/server/auth/actor";
import { arrearsReport, collectionsReport, expenseReport, occupancyReport, rentRoll } from "@/server/services/reports";
import { AGEING_BUCKETS } from "@/server/ledger";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { centsToDecimalString } from "@/lib/money";
import { isISODate, todayISO } from "@/lib/dates";
import { readPeriod } from "../../period";
import { toCsvWithContext } from "@/lib/csv";
import { propertyIdentity } from "@/server/properties/identity";
import { rowPropertyLabels } from "@/server/properties/export-labels";
import { csvIdentityLines, propertyTitle, reportFileName } from "@/lib/report-doc";

// CSV exports (open in Excel). Permissions are checked by each report function.

const m = centsToDecimalString;
const TITLES: Record<string, string> = { occupancy: "Occupancy", "rent-roll": "Rent roll", arrears: "Arrears", collections: "Collections", expenses: "Expenses" };

export async function GET(request: Request, ctx: RouteContext<"/reports/export/[report]">) {
  const actor = await getActor();
  if (!actor) return new Response("Not signed in", { status: 401 });
  const { report } = await ctx.params;
  const sp = Object.fromEntries(new URL(request.url).searchParams);
  const on = sp.on && isISODate(sp.on) ? sp.on : todayISO();
  const { from, to } = readPeriod(sp);

  try {
    // Whose data: the selected property or the portfolio, from the database (never the page's heading).
    const who = await propertyIdentity(actor);
    const portfolio = who.scope === "PORTFOLIO";
    let period = "";
    type Table = [string[], unknown[][]];
    const plain = (head: string[], rows: unknown[][]): Table => [head, rows];
    // In "All properties" each row also names its own property (first column).
    const withProperty = async (kind: Parameters<typeof rowPropertyLabels>[1], ids: string[], head: string[], rows: unknown[][]): Promise<Table> => {
      if (!portfolio) return [head, rows];
      const labels = await rowPropertyLabels(actor, kind, ids);
      return [["Property", ...head], rows.map((r, i) => [labels.get(ids[i]) ?? "", ...r])];
    };
    let table: Table;
    switch (report) {
      case "occupancy": {
        const rows = await occupancyReport(actor, on);
        period = `As at ${on}`;
        table = await withProperty("unit", rows.map((r) => r.id), ["Unit", "Floor", "Type", "Status", "Tenant", "Owner"], rows.map((r) => [r.unitNumber, r.floor, r.unitType, r.status, r.tenant, r.owner]));
        break;
      }
      case "rent-roll": {
        const rows = await rentRoll(actor, on);
        period = `As at ${on}`;
        table = await withProperty("unit", rows.map((r) => r.unitId),
          ["Unit", "Account", "Type", "From", "To", "Due day", "Rent", "Management fee", "Other charges", "Monthly total"],
          rows.map((r) => [r.unitNumber, r.party, r.type, r.startDate, r.endDate, r.dueDay, m(r.rent), m(r.managementFee), m(r.otherCharges), m(r.monthlyTotal)]),
        );
        break;
      }
      case "arrears": {
        const r = await arrearsReport(actor);
        period = `As at ${todayISO()}`;
        // ?detail=invoices: the same balances invoice by invoice. (By account, a portfolio row totals the account across the properties shown.)
        table =
          sp.detail === "invoices"
            ? await withProperty("invoice", r.invoices.map((i) => i.id), ["Invoice", "Account", "Unit", "Due date", "Days overdue", "Original amount", "Paid", "Credited", "Remaining"], r.invoices.map((i) => [i.number, i.party, i.unit, i.dueDate, String(i.daysOverdue), m(i.total), m(i.paid), m(i.credited), m(i.balance)]))
            : plain(["Account", "Units", "Oldest due date", ...AGEING_BUCKETS, "Total"], r.rows.map((x) => [x.party, x.units, x.oldestDue, ...AGEING_BUCKETS.map((b) => m(x.buckets[b])), m(x.total)]));
        break;
      }
      case "collections": {
        const r = await collectionsReport(actor, from, to);
        period = `${from} to ${to}`;
        table = await withProperty("payment", r.rows.map((p) => p.href.replace("/payments/", "")),
          ["Date", "Entry", "Receipt", "Account", "Method", "Reference", "Amount", "Allocated", "Unallocated"],
          r.rows.map((p) => [p.date, p.kind === "REVERSAL" ? "Reversal" : "Received", p.receiptNumber, p.party, p.method, p.reference, m(p.amount), p.allocated == null ? "" : m(p.allocated), p.unallocated == null ? "" : m(p.unallocated)]),
        );
        break;
      }
      case "expenses": {
        const r = await expenseReport(actor, from, to);
        period = `${from} to ${to}`;
        table = await withProperty("expense", r.rows.map((e) => e.id),
          ["Number", "Service month / date", "Recorded", "Paid on", "Category", "Payee", "Description", "Status", "Amount"],
          r.rows.map((e) => [e.number, e.date, e.recordedDate, e.paidDate, e.category, e.payee, e.description, e.status, m(e.amount)]),
        );
        break;
      }
      default:
        return new Response("Unknown report", { status: 404 });
    }
    const csv = toCsvWithContext(
      csvIdentityLines(who, TITLES[report], period, todayISO()),
      table[0],
      table[1],
    );
    await audit(db, actor, { action: "report.export", entityType: "Report", entityId: report, summary: `Exported ${report} report, ${propertyTitle(who)}` });
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${reportFileName(who, TITLES[report], todayISO(), "csv")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionError) return new Response("Not permitted", { status: 403 });
    // A record of a property the reader cannot reach: "not found", never a server error (audit FSA-04).
    if (e instanceof PropertyAccessError) return new Response("Not found", { status: 404 });
    throw e;
  }
}
