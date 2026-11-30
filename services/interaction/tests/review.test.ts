import { describe, expect, it } from "vitest";
import { getUnresolvedFieldNames, hasInvalidReviewFields, markAcknowledgedFields } from "../src/review";

describe("review confirmation", () => {
  it("blocks unacknowledged uncertain fields", () => {
    const fields = {
      deliveryDate: { value: "2026-12-15", confidence: "check" },
      dealValue: { value: null, confidence: "missing" }
    };
    expect(getUnresolvedFieldNames(fields, new Set())).toEqual(["deliveryDate"]);
  });

  it("records an acknowledged field as reviewed without changing its value", () => {
    const fields = { deliveryDate: { value: "2026-12-15", confidence: "check" } };
    const reviewed = markAcknowledgedFields(fields, new Set(["deliveryDate"]));
    expect(reviewed.deliveryDate).toEqual({ value: "2026-12-15", confidence: "certain" });
  });

  it("rejects malformed types and invalid calendar dates", () => {
    expect(hasInvalidReviewFields({ quantity: { value: "500", confidence: "certain" } })).toBe(true);
    expect(hasInvalidReviewFields({ deliveryDate: { value: "2026-02-31", confidence: "certain" } })).toBe(true);
  });
});
