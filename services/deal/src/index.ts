import express, { NextFunction, Request, Response } from "express";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { summarizeDeals } from "./summary";

const port = Number(process.env.PORT || 4003);
const dbPath = process.env.DB_PATH || "data/deal.sqlite";
const stages = ["New Lead", "Contacted", "Negotiation", "Proposal Sent", "Won", "Lost"] as const;
function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
mkdirSync(dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS deals (
    id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, product TEXT, quantity INTEGER,
    value_paise INTEGER, stage TEXT NOT NULL, expected_delivery TEXT,
    stage_changed_at TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS idempotency_keys (key TEXT PRIMARY KEY, resource_id TEXT NOT NULL, created_at TEXT NOT NULL);
`);
if ((db.prepare("SELECT COUNT(*) AS count FROM deals").get() as { count: number }).count === 0) {
  const now = new Date().toISOString();
  db.prepare("INSERT INTO deals (id, customer_id, product, quantity, value_paise, stage, expected_delivery, stage_changed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run("20000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000001", "Industrial valves", 120, 42000000, "Negotiation", null, now, now);
}

const app = express();
app.use((req, res, next) => {
  res.setHeader("X-Request-Id", req.header("X-Request-Id") || randomUUID());
  const requestId = String(res.getHeader("X-Request-Id"));
  const startedAt = Date.now();
  res.on("finish", () => console.log(JSON.stringify({ level: "info", unit: "deal-service", requestId, method: req.method, path: req.path, statusCode: res.statusCode, durationMs: Date.now() - startedAt })));
  next();
});
app.use(express.json({ limit: "32kb" }));
app.get("/health", (_req, res) => res.json({ status: "ok", unit: "deal-service", version: "0.1.0" }));
app.get("/manifest", (_req, res) => res.json({ unit: "deal-service", version: "0.1.0", basePath: "/deals", capabilities: ["deals", "stage-management", "summary"] }));

app.get("/deals/summary", (_req, res) => {
  const rows = db.prepare("SELECT stage, value_paise FROM deals").all() as Array<{ stage: string; value_paise: number | null }>;
  res.json(summarizeDeals(rows));
});
app.get("/deals", (req, res) => {
  const { stage } = req.query;
  const customerId = typeof req.query.customerId === "string" && req.query.customerId.length <= 100 ? req.query.customerId : null;
  if (req.query.customerId !== undefined && customerId === null) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Customer ID must be 100 characters or fewer." } });
  }
  if (stage !== undefined && (typeof stage !== "string" || !stages.includes(stage as typeof stages[number]))) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Unknown deal stage." } });
  }
  const rows = db.prepare(`SELECT * FROM deals
    WHERE (? IS NULL OR customer_id = ?) AND (? IS NULL OR stage = ?)
    ORDER BY created_at DESC`).all(customerId ?? null, customerId ?? null, stage ?? null, stage ?? null);
  res.json({ deals: rows });
});
app.post("/deals", (req, res) => {
  const body = req.body ?? {};
  const { customerId, product, quantity, value, expectedDelivery } = body;
  const stage = body.stage ?? "New Lead";
  if (typeof customerId !== "string" || !customerId || customerId.length > 100 ||
      (product !== undefined && (typeof product !== "string" || product.length > 200)) ||
      (quantity !== undefined && (!Number.isInteger(quantity) || quantity < 0 || quantity > 100000000)) ||
      (value !== undefined && (!Number.isInteger(value) || value < 0 || value > 1e15)) ||
      (expectedDelivery !== undefined && expectedDelivery !== null && !isValidDate(expectedDelivery)) ||
      !stages.includes(stage)) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide valid deal fields and an allowed stage." } });
  }
  const key = req.header("Idempotency-Key");
  if (key && key.length > 200) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Idempotency-Key is too long." } });
  if (key) {
    const old = db.prepare("SELECT resource_id FROM idempotency_keys WHERE key = ?").get(key) as { resource_id: string } | undefined;
    if (old) return res.status(200).json({ deal: db.prepare("SELECT * FROM deals WHERE id = ?").get(old.resource_id) });
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  const create = db.transaction(() => {
    db.prepare("INSERT INTO deals (id, customer_id, product, quantity, value_paise, stage, expected_delivery, stage_changed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, customerId, product?.trim() || null, quantity ?? null, value ?? null, stage, expectedDelivery ?? null, now, now);
    if (key) db.prepare("INSERT INTO idempotency_keys (key, resource_id, created_at) VALUES (?, ?, ?)").run(key, id, now);
  });
  create();
  res.status(201).json({ deal: db.prepare("SELECT * FROM deals WHERE id = ?").get(id) });
});
app.patch("/deals/:id/stage", (req, res) => {
  const { stage } = req.body ?? {};
  if (typeof stage !== "string" || !stages.includes(stage as typeof stages[number])) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Choose an allowed deal stage." } });
  }
  const result = db.prepare("UPDATE deals SET stage = ?, stage_changed_at = ? WHERE id = ?").run(stage, new Date().toISOString(), req.params.id);
  if (!result.changes) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Deal not found." } });
  res.json({ deal: db.prepare("SELECT * FROM deals WHERE id = ?").get(req.params.id) });
});
app.delete("/deals/:id/compensate", (req, res) => {
  const key = req.header("Idempotency-Key");
  if (!key) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Compensation requires its idempotency key." } });
  const removed = db.prepare("DELETE FROM deals WHERE id = ? AND id IN (SELECT resource_id FROM idempotency_keys WHERE key = ?)").run(req.params.id, key);
  db.prepare("DELETE FROM idempotency_keys WHERE key = ? AND resource_id = ?").run(key, req.params.id);
  res.status(removed.changes ? 200 : 404).json({ deleted: Boolean(removed.changes) });
});

app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(error);
  const statusValue = error !== null && typeof error === "object" && "status" in error ? error.status : undefined;
  const status = typeof statusValue === "number" && statusValue >= 400 && statusValue < 500 ? statusValue : 500;
  console.error(JSON.stringify({ level: "error", unit: "deal-service", requestId: res.getHeader("X-Request-Id"), path: req.path, error: String(error) }));
  res.status(status).json({ error: { code: status === 400 ? "VALIDATION_ERROR" : "INTERNAL_ERROR", message: status === 400 ? "Invalid request body." : "The request could not be completed." } });
});

app.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ level: "info", unit: "deal-service", port })));
