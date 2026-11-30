import { describe, expect, it } from "vitest";
import { rankCustomerMatches } from "../src/matching";

const customers = [
  { id: "1", name: "Rakesh", company: "ABC Industries", phone: "+919876543210" },
  { id: "2", name: "Rahul", company: "Sharma Distributors", phone: null }
];

describe("customer matching", () => {
  it("ranks exact name and company matches highest", () => {
    const matches = rankCustomerMatches(customers, { name: "rakesh", company: "ABC Industries" });
    expect(matches[0]).toMatchObject({ id: "1", score: 1 });
  });

  it("uses phone-only matches and omits unrelated customers", () => {
    const matches = rankCustomerMatches(customers, { phone: "919876543210" });
    expect(matches).toEqual([{ ...customers[0], score: 0.7 }]);
  });
});
