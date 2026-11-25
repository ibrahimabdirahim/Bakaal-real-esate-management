import { describe, expect, it } from "vitest";
import { daysLeftText, endingRange, isEndingFilter } from "./agreement-expiry";

describe("agreement expiry", () => {
  const today = "2026-11-24";
  it("ranges: today, within 7 and 30 days (both days included), ended in the last 30 days", () => {
    expect(endingRange("today", today)).toEqual({ from: today, to: today });
    expect(endingRange("7", today)).toEqual({ from: today, to: "2026-12-01" });
    expect(endingRange("30", today)).toEqual({ from: today, to: "2026-12-24" });
    expect(endingRange("ended", today)).toEqual({ from: "2026-10-25", to: "2026-11-23" });
    expect([isEndingFilter("7"), isEndingFilter("90"), isEndingFilter(undefined)]).toEqual([true, false, false]);
  });
  it("days left: today, ahead (across a month end), behind; nothing beyond 30 days or for open-ended agreements", () => {
    expect(daysLeftText(today, today)).toBe("Ends today");
    expect(daysLeftText("2026-11-25", today)).toBe("Ends in 1 day");
    expect(daysLeftText("2026-12-04", today)).toBe("Ends in 10 days");
    expect(daysLeftText("2026-11-21", today)).toBe("Ended 3 days ago");
    expect(daysLeftText("2027-01-31", today)).toBeNull();
    expect(daysLeftText("2026-09-01", today)).toBeNull();
    expect(daysLeftText(null, today)).toBeNull();
  });
});
