export type ReviewField = { value: unknown; confidence?: string; span?: string; unit?: string };

const allowedFields = new Set(["customerName", "company", "phone", "product", "quantity", "dealValue", "deliveryDate", "followUpDate", "followUpAction", "dealStage", "interactionType", "summary"]);
const textLimits: Record<string, number> = {
  customerName: 120, company: 200, phone: 100, product: 200, followUpAction: 200, dealStage: 40, interactionType: 20, summary: 500
};
const stages = new Set(["New Lead", "Contacted", "Negotiation", "Proposal Sent", "Won", "Lost"]);
const interactionTypes = new Set(["note", "call", "meeting", "visit", "email", "whatsapp"]);

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function hasInvalidReviewFields(fields: Record<string, ReviewField>): boolean {
  return Object.entries(fields).some(([name, item]) => {
    if (!allowedFields.has(name) || !item || typeof item !== "object" ||
        (item.confidence !== undefined && !["certain", "check", "missing"].includes(item.confidence)) ||
        (item.span !== undefined && (typeof item.span !== "string" || item.span.length > 1000)) ||
        (item.unit !== undefined && (typeof item.unit !== "string" || item.unit.length > 20))) return true;
    const value = item.value;
    if (value === null) return false;
    if (name === "quantity") return typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100_000_000;
    if (name === "dealValue") return typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1e15;
    if (name === "deliveryDate" || name === "followUpDate") return typeof value !== "string" || !isValidDate(value);
    if (typeof value !== "string" || value.length > (textLimits[name] ?? 1000)) return true;
    if (name === "dealStage" && !stages.has(value)) return true;
    if (name === "interactionType" && !interactionTypes.has(value)) return true;
    return false;
  });
}

export function getUnresolvedFieldNames(fields: Record<string, ReviewField>, acknowledged: Set<string>): string[] {
  return Object.entries(fields)
    .filter(([name, item]) => item?.confidence === "check" && !acknowledged.has(name))
    .map(([name]) => name);
}

export function markAcknowledgedFields(fields: Record<string, ReviewField>, acknowledged: Set<string>): Record<string, ReviewField> {
  return Object.fromEntries(Object.entries(fields).map(([name, item]) => [
    name,
    item?.confidence === "check" && acknowledged.has(name) ? { ...item, confidence: "certain" } : item
  ]));
}
