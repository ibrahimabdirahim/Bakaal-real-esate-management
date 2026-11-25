// Agreement expiry (2026-11-24): which agreements end soon or ended recently, by their end date in the
// building's calendar (the same dates occupancy and billing use; an agreement is in force on its end date).
// Shared by the Agreements filter and the dashboard, so both count the same agreements.
import { addDays, daysBetween, type ISODate } from "@/lib/dates";

export const ENDING_FILTERS = {
  today: "Ending today",
  "7": "Ending within 7 days",
  "30": "Ending within 30 days",
  ended: "Ended in the last 30 days",
} as const;
export type EndingFilter = keyof typeof ENDING_FILTERS;
export const isEndingFilter = (v: unknown): v is EndingFilter => typeof v === "string" && v in ENDING_FILTERS;

/** The end dates an Ending filter covers (both days included). */
export function endingRange(f: EndingFilter, today: ISODate): { from: ISODate; to: ISODate } {
  if (f === "today") return { from: today, to: today };
  if (f === "ended") return { from: addDays(today, -30), to: addDays(today, -1) };
  return { from: today, to: addDays(today, Number(f)) };
}

/** "Ends today", "Ends in 5 days" or "Ended 3 days ago" for an end date within 30 days either side; else null. */
export function daysLeftText(endDate: ISODate | null, today: ISODate): string | null {
  if (!endDate) return null;
  const d = endDate >= today ? daysBetween(today, endDate) : -daysBetween(endDate, today);
  if (d === 0) return "Ends today";
  if (d > 0 && d <= 30) return `Ends in ${d} day${d === 1 ? "" : "s"}`;
  if (d < 0 && d >= -30) return `Ended ${-d} day${d === -1 ? "" : "s"} ago`;
  return null;
}
