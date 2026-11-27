"use client";

import { useRouter } from "next/navigation";

type Group = { label: string; items: { value: string; label: string }[] };

/** The report list on a narrow screen: one select, grouped by category; choosing opens it. */
export function ReportPicker({ groups, current }: { groups: Group[]; current: string }) {
  const router = useRouter();
  return (
    <label className="block md:hidden">
      <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase">Report</span>
      <select
        value={current}
        onChange={(e) => router.push(e.target.value)}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-ink shadow-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500 focus:outline-none"
        data-report-picker
      >
        {groups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.items.map((i) => (
              <option key={i.value} value={i.value}>{i.label}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
