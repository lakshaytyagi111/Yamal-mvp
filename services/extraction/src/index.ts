import express, { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";

type Confidence = "certain" | "check" | "missing";
type Extracted<T> = { value: T | null; confidence: Confidence; span?: string; unit?: string };
type Fields = Record<string, Extracted<unknown>>;

interface ExtractionProvider {
  extract(text: string, today: string): { provider: string; fields: Fields };
}

const DAY_MS = 86_400_000;
const weekdayAliases: Array<{ day: number; names: string[] }> = [
  { day: 0, names: ["sunday", "रविवार"] },
  { day: 1, names: ["monday", "सोमवार"] },
  { day: 2, names: ["tuesday", "मंगलवार"] },
  { day: 3, names: ["wednesday", "बुधवार"] },
  { day: 4, names: ["thursday", "गुरुवार"] },
  { day: 5, names: ["friday", "शुक्रवार"] },
  { day: 6, names: ["saturday", "शनिवार"] }
];
const dealStages = ["New Lead", "Contacted", "Negotiation", "Proposal Sent", "Won", "Lost"];

function field<T>(value: T | null, confidence: Confidence, span?: string, unit?: string): Extracted<T> {
  return { value, confidence, ...(span ? { span } : {}), ...(unit ? { unit } : {}) };
}

function shiftDate(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function dateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function containsHindiWord(text: string, word: string): boolean {
  return new RegExp(`(^|[^\\p{L}])${word}([^\\p{L}]|$)`, "u").test(text);
}

function resolveDate(text: string, today: string): { value: string; confidence: Confidence; span: string } | null {
  const base = new Date(`${today}T00:00:00.000Z`);
  const value = text.trim();
  const lower = value.toLowerCase();
  if (/\b(today|aaj)\b/.test(lower) || containsHindiWord(lower, "आज")) return { value: today, confidence: "certain", span: value };
  if (/\b(tomorrow|kal)\b/.test(lower) || containsHindiWord(lower, "कल")) return { value: dateString(shiftDate(base, 1)), confidence: lower.includes("kal") || containsHindiWord(lower, "कल") ? "check" : "certain", span: value };
  if (/\bparso\b/.test(lower) || containsHindiWord(lower, "परसों")) return { value: dateString(shiftDate(base, 2)), confidence: "check", span: value };
  const dayMatch = lower.match(/\b(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b/);
  if (dayMatch) {
    const day = Number(dayMatch[1]);
    if (day >= 1 && day <= 31) {
      let year = base.getUTCFullYear();
      let month = base.getUTCMonth();
      if (day <= new Date(Date.UTC(year, month + 1, 0)).getUTCDate() && day > base.getUTCDate()) {
        return { value: dateString(new Date(Date.UTC(year, month, day))), confidence: "check", span: value };
      }
      month += 1;
      if (month > 11) { month = 0; year += 1; }
      while (day > new Date(Date.UTC(year, month + 1, 0)).getUTCDate()) {
        month += 1;
        if (month > 11) { month = 0; year += 1; }
      }
      return { value: dateString(new Date(Date.UTC(year, month, day))), confidence: "check", span: value };
    }
  }
  const explicit = lower.match(/\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{4}))?\b/);
  if (explicit) {
    const monthIndex = new Date(`${explicit[2]} 1, 2000`).getMonth();
    let year = explicit[3] ? Number(explicit[3]) : base.getUTCFullYear();
    const day = Number(explicit[1]);
    if (!explicit[3] && new Date(Date.UTC(year, monthIndex, day)) < base) year += 1;
    const date = new Date(Date.UTC(year, monthIndex, day));
    if (date.getUTCMonth() === monthIndex && date.getUTCDate() === day) return { value: dateString(date), confidence: "certain", span: value };
  }
  const weekday = weekdayAliases.find((item) => item.names.some((name) => /^[a-z]+$/i.test(name)
    ? new RegExp(`\\b${name}\\b`, "i").test(lower)
    : containsHindiWord(lower, name)));
  if (weekday) {
    const target = weekday.day;
    const distance = (target - base.getUTCDay() + 7) % 7;
    const next = /\b(next|agle|coming)\b/i.test(lower) || lower.includes("अगले");
    const offset = next && distance === 0 ? 7 : distance;
    return { value: dateString(shiftDate(base, offset)), confidence: "certain", span: value };
  }
  if (/\b(next week|agle hafte)\b/i.test(lower) || lower.includes("अगले हफ्ते")) {
    const daysToMonday = (8 - base.getUTCDay()) % 7 || 7;
    return { value: dateString(shiftDate(base, daysToMonday)), confidence: "check", span: value };
  }
  return null;
}

function findDate(text: string, kind: "delivery" | "followUp", today: string) {
  const pattern = kind === "delivery"
    ? /(?:deliver(?:y)?|dispatch|by|before|पहुंच|डिलीवरी)[^.!?;,\n]{0,50}/i
    : /(?:follow[\s-]?up|call|remind|meet|फॉलो[\s-]?अप|फोन|मिलना)[^.!?;,\n]{0,60}/i;
  const match = text.match(pattern);
  const dateFirst = kind === "followUp"
    ? text.match(/(?:\b(?:today|tomorrow|aaj|kal|parso|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|आज|कल|परसों|\b(?:next|agle)\s+\w+\b|अगले\s+\S+|\b\d{1,2}(?:st|nd|rd|th)?\b)[^.!?;,\n]{0,40}(?:follow[\s-]?up|call|remind|meet|फॉलो[\s-]?अप|फोन|मिलना)/iu)
    : null;
  for (const candidate of [match?.[0], dateFirst?.[0]]) {
    if (!candidate) continue;
    const span = candidate.trim();
    const parsed = resolveDate(span, today);
    if (parsed) return field(parsed.value, parsed.confidence, parsed.span);
  }
  if (match) return field<string>(null, "check", match[0].trim());
  return field<string>(null, "missing");
}

function extractMoney(text: string) {
  const match = text.match(/(?:₹\s*[\d,]+(?:\.\d+)?(?:\s*(?:lakhs?|lac|l|crores?|cr|hazaar|thousand|k))?|(?:rs\.?|inr)\s*[\d,]+(?:\.\d+)?|\b\d+(?:\.\d+)?\s*(?:lakhs?|lac|l|crores?|cr|hazaar|thousand|k)\b)/i);
  if (!match) return field<number>(null, "missing");
  const normalized = match[0].toLowerCase().replace(/[₹,\s]|rs\.?|inr/g, "");
  const amount = Number.parseFloat(normalized);
  if (!Number.isFinite(amount)) return field<number>(null, "check", match[0]);
  let multiplier = 1;
  if (/(lakh|lac|l)$/.test(normalized)) multiplier = 100_000;
  else if (/(crore|cr)$/.test(normalized)) multiplier = 10_000_000;
  else if (/(hazaar|thousand|k)$/.test(normalized)) multiplier = 1_000;
  return field(Math.round(amount * multiplier * 100), "certain", match[0], "paise");
}

function extractQuantity(text: string) {
  const quantity = text.match(/\b(?:need|needs|require(?:s)?|quantity|qty|order(?:ed)?|chahiye|चाहिए)\s*(\d{1,7})(?!\s*(?:₹|rs\.?|inr))\s*(units?|pieces?|pcs|items?|boxes|बॉक्स|यूनिट)?\b/i)
    ?? text.match(/\b(\d{1,7})\s*(units?|pieces?|pcs|items?|boxes|बॉक्स|यूनिट)\b/i);
  if (!quantity) return field<number>(null, "missing");
  const span = quantity[0].trim();
  if (!span) return field<number>(null, "missing");
  return field(Number(quantity[1]), "certain", span);
}

class RulesExtractionProvider implements ExtractionProvider {
  extract(text: string, today: string) {
    const customer = text.match(/\b(?:met(?:\s+with)?|spoke\s+to|called|meeting\s+with|customer)\s+([\p{L}][\p{L}'-]{1,30})/iu)
      ?? text.match(/\b([\p{L}][\p{L}'-]{1,30})\s+(?:ko|se)\b/iu)
      ?? text.match(/([\p{L}]{2,30})\s+(?:से\s*)?(?:मिले|मिली|मिला|बात की|मुलाकात की)/u)
      ?? text.match(/(?:मिले|बात की)\s*([^\s,।.]+)/u);
    const company = text.match(/\bfrom\s+([^,.;\n]+?)(?=,|;|\.| and | they | who |$)/i)
      ?? text.match(/\bcompany\s+(?:is\s+)?([^,.;\n]+?)(?=,|;|\.| and | they | who |$)/i);
    const phone = text.match(/(?:\+?91[\s-]?)?[6-9]\d{9}\b/);
    const product = text.match(/\b(?:product|item)\s+(?:is\s+)?([A-Za-z][\w -]{1,35}?)(?=\s+(?:for|worth|at|deliver|by|and|follow|need|quantity)|[,.!?;]|$)/i)
      ?? text.match(/\b\d+\s+(?:units?|pieces?|pcs|items?)\s+of\s+([A-Za-z][\w -]{1,35}?)(?=[,.!?;]|$)/i);
    const stage = text.match(/\b(new lead|contacted|negotiation|proposal sent|won|lost)\b/i);
    const normalizedStage = stage ? dealStages.find((item) => item.toLowerCase() === stage[1].toLowerCase()) : undefined;
    const followAction = text.match(/\b(follow[\s-]?up|call|remind|meet|send|visit)\b|फॉलो[\s-]?अप|फोन|मिलना/i);
    const type = text.match(/\b(call|meeting|visit|email|whatsapp)\b/i);
    const summary = text.replace(/\s+/g, " ").trim().slice(0, 160);
    return {
      provider: "rules",
      fields: {
        customerName: customer ? field(customer[1], "certain", customer[0]) : field<string>(null, "missing"),
        company: company ? field(company[1].trim(), "certain", company[0]) : field<string>(null, "missing"),
        phone: phone ? field(phone[0].trim(), "certain", phone[0]) : field<string>(null, "missing"),
        product: product ? field(product[1].trim(), "check", product[0]) : field<string>(null, "missing"),
        quantity: extractQuantity(text),
        dealValue: extractMoney(text),
        deliveryDate: findDate(text, "delivery", today),
        followUpDate: findDate(text, "followUp", today),
        followUpAction: followAction ? field(followAction[0], "certain", followAction[0]) : field<string>(null, "missing"),
        dealStage: normalizedStage ? field(normalizedStage, "certain", stage?.[0]) : field<string>(null, "missing"),
        interactionType: type ? field(type[1].toLowerCase(), "certain", type[0]) : field("note", "certain"),
        summary: field(summary || null, summary ? "certain" : "missing", summary || undefined)
      }
    };
  }
}

export const provider: ExtractionProvider = new RulesExtractionProvider();
const app = express();
app.use((req: Request, res: Response, next: NextFunction) => {
  const requestId = req.header("X-Request-Id") || randomUUID();
  res.setHeader("X-Request-Id", requestId);
  const startedAt = Date.now();
  res.on("finish", () => console.log(JSON.stringify({ level: "info", unit: "extraction-service", requestId, method: req.method, path: req.path, statusCode: res.statusCode, durationMs: Date.now() - startedAt })));
  next();
});
app.use(express.json({ limit: "32kb" }));

app.get("/health", (_req, res) => res.json({ status: "ok", unit: "extraction-service", version: "0.1.0" }));
app.get("/manifest", (_req, res) => res.json({ unit: "extraction-service", version: "0.1.0", basePath: "/extract", capabilities: ["rule-based-extraction"] }));
app.post("/extract", (req, res) => {
  const { text, today, timezone } = req.body ?? {};
  if (typeof text !== "string" || text.trim().length === 0 || text.length > 5000) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Text must contain 1–5000 characters." } });
  }
  if ((today !== undefined && (typeof today !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(today) || Number.isNaN(new Date(`${today}T00:00:00.000Z`).getTime()) || dateString(new Date(`${today}T00:00:00.000Z`)) !== today)) ||
      (timezone !== undefined && (typeof timezone !== "string" || timezone.length > 100))) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide a valid date and timezone." } });
  }
  const defaultToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const date = typeof today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : defaultToday;
  return res.json(provider.extract(text.trim(), date));
});

app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(error);
  const statusValue = error !== null && typeof error === "object" && "status" in error ? error.status : undefined;
  const status = typeof statusValue === "number" && statusValue >= 400 && statusValue < 500 ? statusValue : 500;
  console.error(JSON.stringify({ level: "error", unit: "extraction-service", requestId: res.getHeader("X-Request-Id"), path: req.path, error: String(error) }));
  res.status(status).json({ error: { code: status === 400 ? "VALIDATION_ERROR" : "INTERNAL_ERROR", message: status === 400 ? "Invalid request body." : "The request could not be completed." } });
});

const port = Number(process.env.PORT || 4001);
if (typeof require !== "undefined" && require.main === module) {
  app.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ level: "info", unit: "extraction-service", port })));
}
