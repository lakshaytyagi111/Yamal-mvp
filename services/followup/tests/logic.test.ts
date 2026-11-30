import { describe, expect, it } from "vitest";
import { isOverdue } from "../src/logic";

describe("follow-up overdue calculation", () => {
  it("only flags pending items before today", () => {
    expect(isOverdue("Pending", "2026-11-29", "2026-11-30")).toBe(true);
    expect(isOverdue("Pending", "2026-11-30", "2026-11-30")).toBe(false);
    expect(isOverdue("Done", "2026-11-29", "2026-11-30")).toBe(false);
  });
});
