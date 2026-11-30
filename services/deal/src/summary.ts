export type DealSummaryRow = { stage: string; value_paise: number | null };

export function summarizeDeals(deals: DealSummaryRow[]) {
  const openDeals = deals.filter((deal) => deal.stage !== "Won" && deal.stage !== "Lost");
  return {
    openCount: openDeals.length,
    pipelineValuePaise: openDeals.reduce((total, deal) => total + (deal.value_paise ?? 0), 0)
  };
}
