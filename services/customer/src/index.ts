import express, { NextFunction, Request, Response } from "express";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { rankCustomerMatches } from "./matching";

const port = Number(process.env.PORT || 4002);
const dbPath = process.env.DB_PATH || "data/customer.sqlite";
mkdirSync(dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, company TEXT, phone TEXT, email TEXT,
    notes TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS idempotency_keys (key TEXT PRIMARY KEY, resource_id TEXT NOT NULL, created_at TEXT NOT NULL);
`);

const seed = [
  ["10000000-0000-4000-8000-000000000001", "Rakesh", "ABC Industries", "+919876543210"],
  ["10000000-0000-4000-8000-000000000002", "Rahul", "Sharma Distributors", "+919876543211"],
  ["10000000-0000-4000-8000-000000000003", "Amit", "Gupta Enterprises", "+919876543212"],
  ["10000000-0000-4000-8000-000000000004", "Priya", "Metro Wholesale", "+919876543213"],
  ["10000000-0000-4000-8000-000000000005", "Neha", "Sunrise Traders", "+919876543214"]
];
const count = db.prepare("SELECT COUNT(*) AS count FROM customers").get() as { count: number };
if (count.count === 0) {
  const insert = db.prepare("INSERT INTO customers (id, name, company, phone, created_at) VALUES (?, ?, ?, ?, ?)");
  const seedCustomers = db.transaction(() => seed.forEach(([id, name, company, phone]) => insert.run(id, name, company, phone, new Date().toISOString())));
  seedCustomers();
}

const app = express();
app.use((req, res, next) => {
  const requestId = req.header("X-Request-Id") || randomUUID();
  res.setHeader("X-Request-Id", requestId);
  const startedAt = Date.now();
  res.on("finish", () => console.log(JSON.stringify({ level: "info", unit: "customer-service", requestId, method: req.method, path: req.path, statusCode: res.statusCode, durationMs: Date.now() - startedAt })));
  next();
});
app.use(express.json({ limit: "32kb" }));
app.get("/health", (_req, res) => res.json({ status: "ok", unit: "customer-service", version: "0.1.0" }));
app.get("/manifest", (_req, res) => res.json({ unit: "customer-service", version: "0.1.0", basePath: "/customers", capabilities: ["customers", "search", "matching"] }));

app.get("/customers", (req, res) => {
  if (req.query.q !== undefined && (typeof req.query.q !== "string" || req.query.q.length > 200)) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Search query must be 200 characters or fewer." } });
  }
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const rows = query
    ? db.prepare("SELECT * FROM customers WHERE archived = 0 AND (name LIKE ? COLLATE NOCASE OR company LIKE ? COLLATE NOCASE OR phone LIKE ?) ORDER BY name").all(`%${query}%`, `%${query}%`, `%${query}%`)
    : db.prepare("SELECT * FROM customers WHERE archived = 0 ORDER BY name").all();
  res.json({ customers: rows });
});

app.post("/customers/match", (req, res) => {
  const { name, company, phone } = req.body ?? {};
  if ([name, company, phone].some((value) => value !== undefined && (typeof value !== "string" || value.length > 200))) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Customer matching fields must be short text." } });
  }
  const customers = db.prepare("SELECT id, name, company, phone FROM customers WHERE archived = 0").all() as Array<{ id: string; name: string; company: string | null; phone: string | null }>;
  res.json({ candidates: rankCustomerMatches(customers, { name, company, phone }) });
});

app.post("/customers", (req, res) => {
  const body = req.body ?? {};
  const { name, company, phone, email, notes } = body;
  if (typeof name !== "string" || name.trim().length === 0 || name.length > 120 || (!(typeof company === "string" && company.trim()) && !(typeof phone === "string" && phone.trim()))) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "A customer needs a name and a company or phone." } });
  }
  if ([company, phone, email, notes].some((value) => value !== undefined && (typeof value !== "string" || value.length > 1000))) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Customer details must be text under 1000 characters." } });
  }
  const key = req.header("Idempotency-Key");
  if (key && key.length > 200) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Idempotency-Key is too long." } });
  if (key) {
    const old = db.prepare("SELECT resource_id FROM idempotency_keys WHERE key = ?").get(key) as { resource_id: string } | undefined;
    if (old) {
      const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(old.resource_id);
      return res.status(200).json({ customer });
    }
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  const create = db.transaction(() => {
    db.prepare("INSERT INTO customers (id, name, company, phone, email, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, name.trim(), company?.trim() || null, phone?.trim() || null, email?.trim() || null, notes?.trim() || null, now);
    if (key) db.prepare("INSERT INTO idempotency_keys (key, resource_id, created_at) VALUES (?, ?, ?)").run(key, id, now);
  });
  create();
  res.status(201).json({ customer: db.prepare("SELECT * FROM customers WHERE id = ?").get(id) });
});

app.get("/customers/:id", (req, res) => {
  const customer = db.prepare("SELECT * FROM customers WHERE id = ? AND archived = 0").get(req.params.id);
  if (!customer) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Customer not found." } });
  res.json({ customer });
});

app.patch("/customers/:id", (req, res) => {
  const allowed = ["name", "company", "phone", "email", "notes"] as const;
  const changes = allowed.filter((key) => req.body?.[key] !== undefined);
  if (!changes.length || changes.some((key) => typeof req.body[key] !== "string" || req.body[key].length > 1000)) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide valid customer fields to update." } });
  }
  const sql = `UPDATE customers SET ${changes.map((key) => `${key} = @${key}`).join(", ")} WHERE id = @id AND archived = 0`;
  const result = db.prepare(sql).run({ ...Object.fromEntries(changes.map((key) => [key, req.body[key]])), id: req.params.id });
  if (!result.changes) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Customer not found." } });
  res.json({ customer: db.prepare("SELECT * FROM customers WHERE id = ?").get(req.params.id) });
});

app.delete("/customers/:id/compensate", (req, res) => {
  const key = req.header("Idempotency-Key");
  if (!key) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Compensation requires its idempotency key." } });
  const removed = db.prepare("DELETE FROM customers WHERE id = ? AND id IN (SELECT resource_id FROM idempotency_keys WHERE key = ?)").run(req.params.id, key);
  db.prepare("DELETE FROM idempotency_keys WHERE key = ? AND resource_id = ?").run(key, req.params.id);
  res.status(removed.changes ? 200 : 404).json({ deleted: Boolean(removed.changes) });
});

app.delete("/customers/:id", (req, res) => {
  const result = db.prepare("UPDATE customers SET archived = 1 WHERE id = ? AND archived = 0").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Customer not found." } });
  res.status(204).end();
});

app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(error);
  const statusValue = error !== null && typeof error === "object" && "status" in error ? error.status : undefined;
  const status = typeof statusValue === "number" && statusValue >= 400 && statusValue < 500 ? statusValue : 500;
  console.error(JSON.stringify({ level: "error", unit: "customer-service", requestId: res.getHeader("X-Request-Id"), path: req.path, error: String(error) }));
  res.status(status).json({ error: { code: status === 400 ? "VALIDATION_ERROR" : "INTERNAL_ERROR", message: status === 400 ? "Invalid request body." : "The request could not be completed." } });
});

app.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ level: "info", unit: "customer-service", port })));
