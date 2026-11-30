import { describe, expect, it } from "vitest";
import { aggregateHome } from "../src/home";

describe("Home aggregation", () => {
  it("keeps reachable widgets available when a service is down", () => {
    const result = aggregateHome(
      { customers: [{ id: "c1", name: "Rakesh" }] },
      null,
      { followups: [{ id: "f1", customer_id: "c1", due_date: "2026-11-29", status: "Pending" }] },
      "2026-11-30"
    );
    expect(result.widgets.customers.available).toBe(true);
    expect(result.widgets.deals.available).toBe(false);
    expect(result.widgets.followups.data[0]).toMatchObject({ customerName: "Rakesh" });
    expect(result.statistics.overdue).toBe(1);
  });

  it("excludes future follow-ups and caps today list at five", () => {
    const tasks = Array.from({ length: 7 }, (_, index) => ({
      id: `f${index}`, customer_id: "c1", due_date: "2026-11-30", status: "Pending"
    }));
    tasks.push({ id: "future", customer_id: "c1", due_date: "2026-12-01", status: "Pending" });
    const result = aggregateHome({ customers: [] }, { openCount: 0, pipelineValuePaise: 0 }, { followups: tasks }, "2026-11-30");
    expect(result.widgets.followups.data).toHaveLength(5);
  });
});
