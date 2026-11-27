"use client";

import { useEffect, useState } from "react";
import { usePropertyContext } from "@/components/property-context";

export const PROPERTY_CHANNEL = "bakaal-property";

/**
 * Stale-tab protection (2026-11-26). The property choice is per browser, so switching in one tab changes
 * it for every tab. This watcher notices (at once through a BroadcastChannel from the switcher, and again
 * whenever the tab regains focus) when this page was rendered for another property than the one now
 * selected, and asks to reload. Saving from such a page is refused on the server anyway (runAction).
 */
export function PropertyContextWatcher() {
  const pageContext = usePropertyContext();
  const [now, setNow] = useState<{ id: string; label: string } | null>(null);
  useEffect(() => {
    if (pageContext === undefined) return;
    let alive = true;
    const check = () =>
      fetch("/api/session/property", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((b: { propertyContext?: string; label?: string } | null) => {
          if (alive && b?.propertyContext) setNow(b.propertyContext !== pageContext ? { id: b.propertyContext, label: b.label ?? "" } : null);
        })
        .catch(() => undefined);
    const onVisible = () => document.visibilityState === "visible" && check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVisible);
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(PROPERTY_CHANNEL) : null;
    if (channel) channel.onmessage = () => setTimeout(check, 400); // after the other tab's switch is saved
    return () => {
      alive = false;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVisible);
      channel?.close();
    };
  }, [pageContext]);
  if (!now) return null;
  return (
    <div role="alert" className="no-print fixed inset-x-0 top-14 z-50 mx-auto flex max-w-3xl flex-wrap items-center gap-3 rounded-b-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-lg" data-stale-property>
      <p className="min-w-0 flex-1">
        The selected property was changed in another tab (now <b>{now.label}</b>). This page still shows the previous property: reload it before doing anything else. Saving from this page is blocked.
      </p>
      <button type="button" onClick={() => window.location.reload()} className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-medium hover:bg-amber-100">
        Reload page
      </button>
    </div>
  );
}
