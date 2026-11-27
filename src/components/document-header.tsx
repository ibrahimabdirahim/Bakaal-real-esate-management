import type { ReactNode } from "react";
import { PropertyMark } from "@/components/property-mark";
import { propertyContact, propertyPlace, type ReportProperty } from "@/lib/report-doc";

/**
 * The header of a printable document (invoice, receipt, statement): the property's own identity (its image,
 * or its mark), name, code, address and contact, read from the property record, with the document's own
 * details on the right. In "All properties" it shows the portfolio, never one property's identity.
 */
export function DocumentHeader({ property, children }: { property: ReportProperty; children?: ReactNode }) {
  const portfolio = property.scope === "PORTFOLIO";
  return (
    <header className="mb-6 flex flex-col justify-between gap-4 border-b-2 border-navy-900 pb-4 sm:flex-row sm:items-start" data-document-header={portfolio ? "portfolio" : (property.code ?? property.name)}>
      <div className="flex min-w-0 items-start gap-4">
        {portfolio || !property.id ? (
          <PropertyMark portfolio size="lg" />
        ) : (
          <PropertyMark property={{ id: property.id, name: property.name, code: property.code, logoSha256: property.logoSha256 }} size="lg" />
        )}
        <div className="min-w-0">
          <p className="text-lg font-bold tracking-wide text-navy-900 uppercase" data-document-property={property.code ?? ""}>
            {portfolio ? "BAKAAL Property Portfolio" : property.name}
          </p>
          {portfolio ? (
            <p className="text-sm text-slate-600">All properties{property.count != null ? ` (${property.count})` : ""} · Portfolio statement</p>
          ) : (
            <>
              {property.code && <p className="text-sm text-slate-600">Property code: {property.code}</p>}
              {propertyPlace(property) && <p className="text-sm text-slate-600">{propertyPlace(property)}</p>}
              {propertyContact(property) && <p className="text-xs text-slate-500">{propertyContact(property)}</p>}
            </>
          )}
          <p className="mt-1 text-[11px] tracking-wide text-slate-400 uppercase">Managed by BAKAAL Real Estate Management</p>
        </div>
      </div>
      {children && <div className="text-sm sm:text-right">{children}</div>}
    </header>
  );
}
