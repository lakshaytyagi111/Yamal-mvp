import express, { NextFunction, Request, Response } from "express";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { getUnresolvedFieldNames, hasInvalidReviewFields, markAcknowledgedFields, ReviewField } from "./review";

const port = Number(process.env.PORT || 4005);
const dbPath = process.env.DB_PATH || "data/interaction.sqlite";
const services = {
  extraction: process.env.EXTRACTION_URL || "http://localhost:4001",
  customer: process.env.CUSTOMER_URL || "http://localhost:4002",
  deal: process.env.DEAL_URL || "http://localhost:4003",
  followup: process.env.FOLLOWUP_URL || "http://localhost:4004"
};
mkdirSync(dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS interactions (
    id TEXT PRIMARY KEY, customer_id TEXT, deal_id TEXT, followup_id TEXT,
    transcript TEXT NOT NULL, summary TEXT, type TEXT, fields_json TEXT NOT NULL,
    status TEXT NOT NULL, idempotency_key TEXT UNIQUE, created_at TEXT NOT NULL
  );
`);
if ((db.prepare("SELECT COUNT(*) AS count FROM interactions").get() as { count: number }).count === 0) {
  db.prepare(`INSERT INTO interactions (id, customer_id, deal_id, transcript, summary, type, fields_json, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'saved', ?)`)
    .run(
      "40000000-0000-4000-8000-000000000001",
      "10000000-0000-4000-8000-000000000001",
      "20000000-0000-4000-8000-000000000001",
      "Met Rakesh from ABC Industries to discuss industrial valve requirements.",
      "Discussed industrial valve requirements.",
      "meeting",
      JSON.stringify({}),
      new Date(Date.now() - 86_400_000).toISOString()
    );
}

type FieldValue = ReviewField;
type DraftFields = Record<string, FieldValue>;
class ServiceError extends Error {
  constructor(message: string, readonly status: number = 503, readonly code = "UPSTREAM_ERROR") { super(message); }
}

async function call<T>(base: string, path: string, init: RequestInit, requestId: string): Promise<T> {
  let response: globalThis.Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", "X-Request-Id": requestId, ...init.headers }
    });
  } catch (error) {
    throw new ServiceError(`A required service is unavailable: ${String(error)}`);
  }
  const body = await response.json().catch(() => ({})) as T & { error?: { message?: string } };
  if (!response.ok) throw new ServiceError(body.error?.message || `Upstream service returned ${response.status}.`, response.status, "UPSTREAM_ERROR");
  return body;
}

function value(fields: DraftFields, name: string) {
  return fields[name]?.value ?? null;
}

function sendCompensation(base: string, path: string, key: string, requestId: string) {
  return call<{ deleted: boolean }>(base, path, { method: "DELETE", headers: { "Idempotency-Key": key } }, requestId);
}

const app = express();
app.use((req, res, next) => {
  const id = req.header("X-Request-Id") || randomUUID();
  res.setHeader("X-Request-Id", id);
  res.locals.requestId = id;
  const startedAt = Date.now();
  res.on("finish", () => console.log(JSON.stringify({ level: "info", unit: "interaction-service", requestId: id, method: req.method, path: req.path, statusCode: res.statusCode, durationMs: Date.now() - startedAt })));
  next();
});
app.use(express.json({ limit: "64kb" }));
app.get("/health", (_req, res) => res.json({ status: "ok", unit: "interaction-service", version: "0.1.0" }));
app.get("/manifest", (_req, res) => res.json({ unit: "interaction-service", version: "0.1.0", basePath: "/interactions", capabilities: ["preview", "confirm", "history"] }));

app.post("/interactions/preview", async (req, res, next) => {
  try {
    const { text, today } = req.body ?? {};
    if (typeof text !== "string" || !text.trim() || text.length > 5000) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Transcript must contain 1–5000 characters." } });
    }
    const requestId = res.locals.requestId as string;
    const extraction = await call<{ provider: string; fields: DraftFields }>(services.extraction, "/extract", {
      method: "POST", body: JSON.stringify({ text: text.trim(), ...(typeof today === "string" ? { today } : {}) })
    }, requestId);
    const fields = extraction.fields;
    const name = value(fields, "customerName");
    const company = value(fields, "company");
    const phone = value(fields, "phone");
    const customerMatch = await call<{ candidates: Array<Record<string, unknown>> }>(services.customer, "/customers/match", {
      method: "POST",
      body: JSON.stringify({
        ...(typeof name === "string" ? { name } : {}),
        ...(typeof company === "string" ? { company } : {}),
        ...(typeof phone === "string" ? { phone } : {})
      })
    }, requestId);
    res.json({
      transcript: text.trim(), provider: extraction.provider, fields,
      candidates: customerMatch.candidates,
      customerId: customerMatch.candidates[0]?.score && Number(customerMatch.candidates[0].score) >= 0.8 ? customerMatch.candidates[0].id : null
    });
  } catch (error) { next(error); }
});

app.post("/interactions/confirm", async (req, res, next) => {
  const requestId = res.locals.requestId as string;
  const body = req.body ?? {};
  const { transcript, fields, customerId, acknowledgedFields } = body as {
    transcript?: unknown; fields?: unknown; customerId?: unknown; acknowledgedFields?: unknown;
  };
  const key = req.header("Idempotency-Key");
  if (typeof transcript !== "string" || !transcript.trim() || transcript.length > 5000 ||
      !fields || typeof fields !== "object" || Array.isArray(fields) ||
      (customerId !== undefined && customerId !== null && (typeof customerId !== "string" || customerId.length > 100)) ||
      !key || key.length > 180 ||
      (acknowledgedFields !== undefined && (!Array.isArray(acknowledgedFields) || acknowledgedFields.length > 12 || acknowledgedFields.some((item: unknown) => typeof item !== "string" || item.length > 100)))) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide transcript, reviewed fields, and an Idempotency-Key." } });
  }
  const draftFields = fields as DraftFields;
  if (hasInvalidReviewFields(draftFields)) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Reviewed fields contain invalid values." } });
  const acknowledged = new Set((acknowledgedFields || []) as string[]);
  const unresolved = getUnresolvedFieldNames(draftFields, acknowledged);
  if (unresolved.length) return res.status(400).json({ error: { code: "UNRESOLVED_FIELDS", message: "Review and acknowledge uncertain fields before saving.", fields: unresolved } });
  const reviewedFields = markAcknowledgedFields(draftFields, acknowledged);
  if (typeof value(reviewedFields, "customerName") !== "string" || !String(value(reviewedFields, "customerName")).trim()) {
    return res.status(400).json({ error: { code: "CUSTOMER_REQUIRED", message: "Add a customer name before saving." } });
  }

  const existing = db.prepare("SELECT * FROM interactions WHERE idempotency_key = ?").get(key) as Record<string, unknown> | undefined;
  if (existing?.status === "saved") return res.status(200).json({ interaction: existing, duplicate: true });
  const interactionId = typeof existing?.id === "string" ? existing.id : randomUUID();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO interactions (id, transcript, summary, type, fields_json, status, idempotency_key, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
    ON CONFLICT(idempotency_key) DO UPDATE SET transcript = excluded.transcript, summary = excluded.summary,
    type = excluded.type, fields_json = excluded.fields_json, status = 'pending'`)
    .run(interactionId, transcript.trim(), String(value(reviewedFields, "summary") || ""), String(value(reviewedFields, "interactionType") || "note"), JSON.stringify(reviewedFields), key, now);

  let createdCustomerId: string | null = null;
  let createdDealId: string | null = null;
  let createdFollowupId: string | null = null;
  let linkedCustomerId: string | null = null;
  const rollbackKey = `${key}:save`;
  try {
    if (typeof customerId === "string" && customerId) {
      await call(services.customer, `/customers/${encodeURIComponent(customerId)}`, { method: "GET" }, requestId);
      linkedCustomerId = customerId;
    } else {
      const customerBody = {
        name: String(value(reviewedFields, "customerName")).trim(),
        ...(typeof value(reviewedFields, "company") === "string" ? { company: value(reviewedFields, "company") } : {}),
        ...(typeof value(reviewedFields, "phone") === "string" ? { phone: value(reviewedFields, "phone") } : {})
      };
      const result = await call<{ customer: { id: string } }>(services.customer, "/customers", {
        method: "POST", body: JSON.stringify(customerBody), headers: { "Idempotency-Key": `${rollbackKey}:customer` }
      }, requestId);
      linkedCustomerId = result.customer.id;
      if (result.customer.id) createdCustomerId = result.customer.id;
    }

    const hasDeal = ["product", "quantity", "dealValue", "deliveryDate", "dealStage"].some((name) => value(reviewedFields, name) !== null);
    if (hasDeal) {
      const dealResult = await call<{ deal: { id: string } }>(services.deal, "/deals", {
        method: "POST",
        body: JSON.stringify({
          customerId: linkedCustomerId,
          ...(typeof value(reviewedFields, "product") === "string" ? { product: value(reviewedFields, "product") } : {}),
          ...(typeof value(reviewedFields, "quantity") === "number" ? { quantity: value(reviewedFields, "quantity") } : {}),
          ...(typeof value(reviewedFields, "dealValue") === "number" ? { value: value(reviewedFields, "dealValue") } : {}),
          ...(typeof value(reviewedFields, "deliveryDate") === "string" ? { expectedDelivery: value(reviewedFields, "deliveryDate") } : {}),
          ...(typeof value(reviewedFields, "dealStage") === "string" ? { stage: value(reviewedFields, "dealStage") } : {})
        }),
        headers: { "Idempotency-Key": `${rollbackKey}:deal` }
      }, requestId);
      createdDealId = dealResult.deal.id;
    }

    if (typeof value(reviewedFields, "followUpDate") === "string") {
      const followupResult = await call<{ followup: { id: string } }>(services.followup, "/followups", {
        method: "POST",
        body: JSON.stringify({
          customerId: linkedCustomerId,
          title: typeof value(reviewedFields, "followUpAction") === "string" ? value(reviewedFields, "followUpAction") : "Follow up with customer",
          dueDate: value(reviewedFields, "followUpDate"),
          priority: "Normal"
        }),
        headers: { "Idempotency-Key": `${rollbackKey}:followup` }
      }, requestId);
      createdFollowupId = followupResult.followup.id;
    }

    const fieldsJson = JSON.stringify(reviewedFields);
    db.prepare("UPDATE interactions SET customer_id = ?, deal_id = ?, followup_id = ?, fields_json = ?, status = 'saved' WHERE id = ?")
      .run(linkedCustomerId, createdDealId, createdFollowupId, fieldsJson, interactionId);
    const interaction = db.prepare("SELECT * FROM interactions WHERE id = ?").get(interactionId);
    return res.status(201).json({ interaction, customerId: linkedCustomerId, dealId: createdDealId, followupId: createdFollowupId });
  } catch (error) {
    const compensationErrors: string[] = [];
    for (const [createdId, base, path] of [
      [createdFollowupId, services.followup, `/followups/${createdFollowupId}/compensate`],
      [createdDealId, services.deal, `/deals/${createdDealId}/compensate`],
      [createdCustomerId, services.customer, `/customers/${createdCustomerId}/compensate`]
    ] as Array<[string | null, string, string]>) {
      if (!createdId) continue;
      try {
        const resourceKey = createdId === createdCustomerId ? `${rollbackKey}:customer` : createdId === createdDealId ? `${rollbackKey}:deal` : `${rollbackKey}:followup`;
        await sendCompensation(base, path, resourceKey, requestId);
      } catch (compensationError) {
        compensationErrors.push(String(compensationError));
      }
    }
    db.prepare("UPDATE interactions SET customer_id = ?, deal_id = NULL, followup_id = NULL, status = 'failed' WHERE id = ?")
      .run(linkedCustomerId, interactionId);
    console.error(JSON.stringify({ level: "error", unit: "interaction-service", requestId, interactionId, message: String(error), compensationErrors }));
    next(error);
  }
});

app.get("/interactions", (req, res) => {
  const customerId = typeof req.query.customerId === "string" && req.query.customerId.length <= 100 ? req.query.customerId : null;
  if (req.query.customerId !== undefined && customerId === null) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Customer ID must be 100 characters or fewer." } });
  }
  const interactions = db.prepare("SELECT * FROM interactions WHERE status = 'saved' AND (? IS NULL OR customer_id = ?) ORDER BY created_at DESC")
    .all(customerId, customerId) as Array<Record<string, unknown> & { fields_json: string }>;
  res.json({ interactions: interactions.map((row) => ({ ...row, fields: JSON.parse(row.fields_json) })) });
});

app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  const statusValue = error !== null && typeof error === "object" && "status" in error ? error.status : undefined;
  const status = error instanceof ServiceError ? error.status :
    typeof statusValue === "number" && statusValue >= 400 && statusValue < 500 ? statusValue : 500;
  const code = error instanceof ServiceError ? error.code : status === 400 ? "VALIDATION_ERROR" : "SAVE_FAILED";
  const message = error instanceof ServiceError ? error.message :
    status === 400 ? "Invalid request body." : "The interaction could not be saved. Please try again.";
  console.error(JSON.stringify({ level: "error", unit: "interaction-service", requestId: res.getHeader("X-Request-Id"), message, error: String(error) }));
  res.status(status).json({ error: { code, message } });
});

app.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ level: "info", unit: "interaction-service", port })));
