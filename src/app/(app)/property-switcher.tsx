"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, Check, ChevronDown } from "lucide-react";
import { switchPropertyAction } from "./properties/actions";
import { PropertyMark } from "@/components/property-mark";
import { PROPERTY_CHANNEL } from "@/components/property-context-watcher";

export interface SwitcherProperty {
  id: string;
  name: string;
  code: string | null;
  city: string | null;
  status: "ACTIVE" | "INACTIVE" | "ARCHIVED";
  logoSha256?: string | null;
}

/**
 * The property context (multi-property): which property the pages work in, or "All properties". Only the
 * properties the user may reach are listed; the server re-checks the choice on every request. A user
 * with one property sees its name without a menu.
 */
export function PropertySwitcher({ properties, selectedId }: { properties: SwitcherProperty[]; selectedId: string | null }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const pathname = usePathname();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  const selected = properties.find((p) => p.id === selectedId) ?? null;
  const label = selected ? `${selected.code ? `${selected.code} · ` : ""}${selected.name}` : `All properties (${properties.filter((p) => p.status !== "ARCHIVED").length})`;
  if (properties.length <= 1) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted" data-property-context={selected?.id ?? ""}>
        {properties[0] ? <PropertyMark property={properties[0]} size="xs" /> : <Building2 className="size-3.5 shrink-0" aria-hidden />}
        <span className="truncate">{selected ? label : properties[0]?.name ?? "No property"}</span>
      </span>
    );
  }
  const term = q.trim().toLowerCase();
  const shown = properties.filter((p) => !term || `${p.code ?? ""} ${p.name} ${p.city ?? ""}`.toLowerCase().includes(term));
  return (
    <div ref={box} className="relative" data-property-switcher>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex max-w-[16rem] items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1 text-xs font-medium text-ink shadow-sm hover:bg-surface sm:max-w-xs"
        data-property-context={selected?.id ?? "ALL"}
      >
        {selected ? <PropertyMark property={selected} size="xs" /> : <PropertyMark portfolio size="xs" />}
        <span className="truncate">{label}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted" aria-hidden />
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-line bg-white shadow-lg" role="listbox" aria-label="Choose a property">
          <input autoFocus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code, name or city" aria-label="Search properties" className="w-full border-b border-line px-3 py-2 text-sm outline-none" />
          {/* Other open tabs of this browser are told at once that the property changed (they then ask to reload). */}
          <form action={switchPropertyAction} onSubmit={() => { try { const c = new BroadcastChannel(PROPERTY_CHANNEL); c.postMessage("switched"); c.close(); } catch {} }}>
            <input type="hidden" name="returnTo" value={pathname} />
            {!term && (
              <button name="propertyId" value="ALL" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-primary-50" role="option" aria-selected={!selected}>
                <PropertyMark portfolio size="sm" />
                <span className="flex-1"><b>All properties</b><span className="block text-xs text-muted">Portfolio view</span></span>
                {!selected && <Check className="size-4 text-primary-600" aria-hidden />}
              </button>
            )}
            {shown.map((p) => (
              <button key={p.id} name="propertyId" value={p.id} className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-sm hover:bg-primary-50" role="option" aria-selected={p.id === selectedId}>
                <PropertyMark property={p} size="sm" />
                <span className="min-w-0 flex-1">
                  <b>{p.code ?? "—"}</b> <span className="truncate">{p.name}</span>
                  <span className="block text-xs text-muted">{[p.city, p.status !== "ACTIVE" ? p.status.toLowerCase() : null].filter(Boolean).join(" · ") || " "}</span>
                </span>
                {p.id === selectedId && <Check className="size-4 text-primary-600" aria-hidden />}
              </button>
            ))}
            {shown.length === 0 && <p className="px-3 py-3 text-sm text-muted">No property matches.</p>}
          </form>
          <Link href="/properties" className="block border-t border-line px-3 py-2 text-xs text-primary-700 hover:underline">Manage properties →</Link>
        </div>
      )}
    </div>
  );
}
