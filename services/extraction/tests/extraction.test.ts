import { describe, expect, it } from "vitest";
import { provider } from "../src/index";

describe("rules extraction", () => {
  it("extracts quantity and follow-up date without inventing a value", () => {
    const result = provider.extract("Met Rakesh from ABC Industries, they need 500 units, follow up next Monday.", "2026-11-30");
    expect(result.fields.customerName.value).toBe("Rakesh");
    expect(result.fields.company.value).toBe("ABC Industries");
    expect(result.fields.quantity.value).toBe(500);
    expect(result.fields.followUpDate.value).toBe("2026-12-07");
    expect(result.fields.dealValue).toMatchObject({ value: null, confidence: "missing" });
  });

  it("keeps money separate from item quantity and converts lakh to paise", () => {
    const result = provider.extract("Need 500 units worth ₹2 lakh.", "2026-11-30");
    expect(result.fields.quantity.value).toBe(500);
    expect(result.fields.dealValue).toMatchObject({ value: 20_000_000, unit: "paise" });
  });

  it("marks a bare day number for review and resolves it to the next date", () => {
    const result = provider.extract("Call the customer and follow up by the 15th.", "2026-11-30");
    expect(result.fields.followUpDate).toMatchObject({ value: "2026-12-15", confidence: "check" });
  });

  it("leaves unmentioned product details missing", () => {
    const result = provider.extract("Met Rakesh from ABC Industries.", "2026-11-30");
    expect(result.fields.product).toMatchObject({ value: null, confidence: "missing" });
  });

  it("supports Hinglish names and a date before the follow-up phrase", () => {
    const result = provider.extract("Rahul ko 300 pieces chahiye, kal follow up karna.", "2026-11-30");
    expect(result.fields.customerName.value).toBe("Rahul");
    expect(result.fields.quantity.value).toBe(300);
    expect(result.fields.followUpDate).toMatchObject({ value: "2026-12-01", confidence: "check" });
  });

  it("recognizes Hindi follow-up phrases and weekdays", () => {
    const result = provider.extract("राहुल से मिले, अगले सोमवार फॉलो अप करना।", "2026-11-30");
    expect(result.fields.customerName.value).toBe("राहुल");
    expect(result.fields.followUpDate.value).toBe("2026-12-07");
  });
});
