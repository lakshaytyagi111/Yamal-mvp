import { describe, expect, it } from "vitest";
import { summarizeDeals } from "../src/summary";

describe("deal summary", () => {
  it("counts and values only open deals", () => {
    expect(summarizeDeals([
      { stage: "New Lead", value_paise: 12500 },
      { stage: "Negotiation", value_paise: null },
      { stage: "Won", value_paise: 90000 },
      { stage: "Lost", value_paise: 45000 }
    ])).toEqual({ openCount: 2, pipelineValuePaise: 12500 });
  });
});
