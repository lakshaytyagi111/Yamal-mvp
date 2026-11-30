export type HomeCustomer = { id: string; name: string; company?: string };
export type HomeFollowup = { id: string; customer_id: string; due_date: string; status: string; [key: string]: unknown };
export type DealSummary = { openCount: number; pipelineValuePaise: number };

export function aggregateHome(
  customersPayload: { customers?: HomeCustomer[] } | null,
  dealSummary: DealSummary | null,
  followupsPayload: { followups?: HomeFollowup[] } | null,
  today: string
) {
  const customers = customersPayload?.customers || [];
  const followups = followupsPayload?.followups || [];
  const customerById = new Map(customers.map((customer) => [customer.id, customer]));
  const todayList = followups
    .filter((task) => task.due_date <= today)
    .map((task) => ({ ...task, customerName: customerById.get(task.customer_id)?.name || "Customer" }))
    .slice(0, 5);
  return {
    statistics: {
      openDeals: dealSummary?.openCount ?? null,
      pipelineValuePaise: dealSummary?.pipelineValuePaise ?? null,
      overdue: followups.filter((task) => task.due_date < today && task.status === "Pending").length
    },
    widgets: {
      customers: { available: Boolean(customersPayload), data: customers },
      deals: { available: Boolean(dealSummary), data: dealSummary },
      followups: { available: Boolean(followupsPayload), data: todayList }
    }
  };
}
