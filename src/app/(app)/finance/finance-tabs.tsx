import Link from "next/link";
import type { Actor } from "@/server/auth/actor";
import { can, type Permission } from "@/server/auth/permissions";
import { Plus, Wallet } from "lucide-react";
import { ButtonLink } from "@/components/ui";
import { RowActions, type RowAction } from "@/components/row-actions";

/**
 * The Billing & Payments workspace (F49): two lists, Invoices and Payments, each with its own records
 * and actions. Billing runs, credit notes and notices are in the Billing Tools menu of every page's
 * header (2026-11-24); the overview (monthly chart, upcoming billing, ledger) is a link beside the tabs. An account filter (?partyId=)
 * is kept when switching tabs.
 */
const TABS: { key: string; href: string; label: string; permission: Permission[] }[] = [
  { key: "billing", href: "/invoices", label: "Invoices", permission: ["invoices.view"] },
  { key: "payments", href: "/payments", label: "Payments", permission: ["payments.view"] },
];

export function FinanceTabs({ actor, current, partyId }: { actor: Actor; current?: string; partyId?: string }) {
  const tabs = TABS.filter((t) => t.permission.every((p) => can(actor.role, p)));
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Billing and payments" className="no-print -mx-4 mb-6 flex items-center gap-1 overflow-x-auto border-b border-line px-4 sm:mx-0 sm:px-0">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={partyId ? `${t.href}?partyId=${encodeURIComponent(partyId)}` : t.href}
          aria-current={current === t.key ? "page" : undefined}
          className={`-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap ${current === t.key ? "border-primary-600 text-primary-700" : "border-transparent text-muted hover:border-slate-300 hover:text-ink"}`}
        >
          {t.label}
        </Link>
      ))}
      <Link href="/finance" aria-current={current === "overview" ? "page" : undefined} className={`ml-auto shrink-0 px-2 py-2.5 text-xs font-medium whitespace-nowrap ${current === "overview" ? "text-primary-700" : "text-muted hover:text-ink"}`}>
        Billing overview
      </Link>
    </nav>
  );
}

/**
 * Billing Tools (2026-11-24): the less frequent billing pages in one compact menu, the same on every
 * Billing & Payments page. "Generate Bills" is the one billing workflow (month, any charge types, all or
 * chosen accounts, preview, confirm) — it replaces the separate Generate Rent / Service / Shared /
 * Management Fee / Recurring and Bulk Create entries, which all opened that same page.
 */
export function billingTools(actor: Actor, { month, exportQuery = "" }: { month?: string; exportQuery?: string } = {}): RowAction[] {
  const items: RowAction[] = [];
  if (can(actor.role, "billing.preview")) {
    items.push({ label: "Generate Bills", href: month ? `/billing?month=${month}` : "/billing" });
    items.push({ label: "Billing History", href: "/billing?view=history" });
  }
  if (can(actor.role, "invoices.view")) items.push({ label: "Credit Notes", href: "/invoices?view=credit-notes" });
  if (can(actor.role, "notices.view")) items.push({ label: "Notices & Arrears", href: "/notices" });
  if (can(actor.role, "invoices.view")) items.push({ label: "Export Billing Report (CSV)", href: `/api/billing-report?download=1${exportQuery ? `&${exportQuery}` : ""}` });
  return items;
}

/** The header actions of the Billing & Payments pages: Create Invoice and Record Payment (primary), then Billing Tools. */
export function BillingActions({ actor, partyId, month, exportQuery }: { actor: Actor; partyId?: string; month?: string; exportQuery?: string }) {
  const tools = billingTools(actor, { month, exportQuery });
  return (
    <>
      {can(actor.role, "invoices.create_manual") && <ButtonLink href={partyId ? `/invoices/new?partyId=${partyId}` : "/invoices/new"} icon={Plus}>Create Invoice</ButtonLink>}
      {can(actor.role, "payments.record") && <ButtonLink variant="secondary" href={partyId ? `/payments/new?partyId=${partyId}` : "/payments/new"} icon={Wallet}>Record Payment</ButtonLink>}
      {tools.length > 0 && <RowActions label="Billing tools" buttonLabel="Billing Tools" prominent items={tools} />}
    </>
  );
}
