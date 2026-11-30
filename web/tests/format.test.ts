import { describe, expect, it } from "vitest";
import { formatCurrency, formatDate, formatDateWithWeekday } from "../src/format";

describe("display formatting", () => {
  it("formats paise as Indian currency and preserves decimals", () => {
    expect(formatCurrency(12345678)).toContain("1,23,456.78");
    expect(formatCurrency(null)).toBe("—");
  });

  it("formats ISO dates as local calendar dates", () => {
    expect(formatDate("2026-12-07")).toBe("7 Dec 2026");
    expect(formatDateWithWeekday("2026-12-07")).toContain("Monday");
    expect(formatDate(null)).toBe("Not set");
  });
});
