import express, { NextFunction, Request, Response } from "express";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isOverdue } from "./logic";

const port = Number(process.env.PORT || 4004);
const dbPath = process.env.DB_PATH || "data/followup.sqlite";
function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
mkdirSync(dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS followups (
    id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, title TEXT NOT NULL, due_date TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'Normal', status TEXT NOT NULL DEFAULT 'Pending',
    completed_at TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS idempotency_keys (key TEXT PRIMARY KEY, resource_id TEXT NOT NULL, created_at TEXT NOT NULL);
`);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
if ((db.prepare("SELECT COUNT(*) AS count FROM followups").get() as { count: number }).count === 0) {
  const yesterdayDate = new Date(`${today}T00:00:00.000Z`);
  yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
  const yesterday = yesterdayDate.toISOString().slice(0, 10);
  const now = new Date().toISOString();
  const insert = db.prepare("INSERT INTO followups (id, customer_id, title, due_date, priority, status, created_at) VALUES (?, ?, ?, ?, ?, 'Pending', ?)");
  insert.run("30000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000001", "Check valve requirements", today, "High", now);
  insert.run("30000000-0000-4000-8000-000000000002", "10000000-0000-4000-8000-000000000002", "Send updated price list", yesterday, "Normal", now);
}

const app = express();
app.use((req, res, next) => {
  res.setHeader("X-Request-Id", req.header("X-Request-Id") || randomUUID());
  const requestId = String(res.getHeader("X-Request-Id"));
  const startedAt = Date.now();
  res.on("finish", () => console.log(JSON.stringify({ level: "info", unit: "followup-service", requestId, method: req.method, path: req.path, statusCode: res.statusCode, durationMs: Date.now() - startedAt })));
  next();
});
app.use(express.json({ limit: "32kb" }));
app.get("/health", (_req, res) => res.json({ status: "ok", unit: "followup-service", version: "0.1.0" }));
app.get("/manifest", (_req, res) => res.json({ unit: "followup-service", version: "0.1.0", basePath: "/followups", capabilities: ["followups", "overdue", "calendar-export"] }));

app.get("/followups", (req, res) => {
  if (req.query.status !== undefined && typeof req.query.status !== "string") {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Status must be a single string value." } });
  }
  const status = typeof req.query.status === "string" ? req.query.status.toLowerCase() : "";
  const customerId = typeof req.query.customerId === "string" ? req.query.customerId : null;
  if (req.query.customerId !== undefined && (!customerId || customerId.length > 100)) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Customer ID must be 100 characters or fewer." } });
  }
  if (status && !["pending", "overdue", "done"].includes(status)) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Status must be pending, overdue, or done." } });
  }
  const rows = db.prepare("SELECT * FROM followups WHERE (? IS NULL OR customer_id = ?) ORDER BY due_date, created_at")
    .all(customerId, customerId) as Array<Record<string, unknown> & { status: string; due_date: string }>;
  const filtered = rows.map((row) => ({ ...row, overdue: isOverdue(row.status, row.due_date, today) }))
    .filter((row) => !status || (status === "pending" ? row.status === "Pending" : status === "done" ? row.status === "Done" : row.status === "Pending" && row.due_date < today));
  res.json({ followups: filtered });
});
app.post("/followups", (req, res) => {
  const body = req.body ?? {};
  const { customerId, title, dueDate } = body;
  const priority = body.priority ?? "Normal";
  if (typeof customerId !== "string" || !customerId || customerId.length > 100 ||
      typeof title !== "string" || !title.trim() || title.length > 200 ||
      !isValidDate(dueDate) ||
      !["Low", "Normal", "High"].includes(priority)) {
    return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide a customer, title, valid due date, and allowed priority." } });
  }
  const key = req.header("Idempotency-Key");
  if (key && key.length > 200) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Idempotency-Key is too long." } });
  if (key) {
    const old = db.prepare("SELECT resource_id FROM idempotency_keys WHERE key = ?").get(key) as { resource_id: string } | undefined;
    if (old) return res.status(200).json({ followup: db.prepare("SELECT * FROM followups WHERE id = ?").get(old.resource_id) });
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  const create = db.transaction(() => {
    db.prepare("INSERT INTO followups (id, customer_id, title, due_date, priority, status, created_at) VALUES (?, ?, ?, ?, ?, 'Pending', ?)")
      .run(id, customerId, title.trim(), dueDate, priority, now);
    if (key) db.prepare("INSERT INTO idempotency_keys (key, resource_id, created_at) VALUES (?, ?, ?)").run(key, id, now);
  });
  create();
  res.status(201).json({ followup: db.prepare("SELECT * FROM followups WHERE id = ?").get(id) });
});
app.patch("/followups/:id/complete", (req, res) => {
  const result = db.prepare("UPDATE followups SET status = 'Done', completed_at = ? WHERE id = ? AND status = 'Pending'").run(new Date().toISOString(), req.params.id);
  if (!result.changes) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Pending follow-up not found." } });
  res.json({ followup: db.prepare("SELECT * FROM followups WHERE id = ?").get(req.params.id) });
});
app.delete("/followups/:id/compensate", (req, res) => {
  const key = req.header("Idempotency-Key");
  if (!key) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Compensation requires its idempotency key." } });
  const removed = db.prepare("DELETE FROM followups WHERE id = ? AND id IN (SELECT resource_id FROM idempotency_keys WHERE key = ?)").run(req.params.id, key);
  db.prepare("DELETE FROM idempotency_keys WHERE key = ? AND resource_id = ?").run(key, req.params.id);
  res.status(removed.changes ? 200 : 404).json({ deleted: Boolean(removed.changes) });
});
app.get("/followups/:id/ics", async (req, res) => {
  const task = db.prepare("SELECT * FROM followups WHERE id = ?").get(req.params.id) as { id: string; customer_id: string; title: string; due_date: string } | undefined;
  if (!task) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Follow-up not found." } });
  const customerUrl = process.env.CUSTOMER_URL;
  if (!customerUrl) return res.status(503).json({ error: { code: "UPSTREAM_UNAVAILABLE", message: "Customer information is unavailable for this calendar export." } });
  try {
    const response = await fetch(`${customerUrl}/customers/${encodeURIComponent(task.customer_id)}`, { headers: { "X-Request-Id": req.header("X-Request-Id") || randomUUID() } });
    if (!response.ok) return res.status(503).json({ error: { code: "UPSTREAM_UNAVAILABLE", message: "Customer information is unavailable for this calendar export." } });
    const payload = await response.json() as { customer?: { name?: string } };
    const date = task.due_date.replace(/-/g, "");
    const endDate = new Date(`${task.due_date}T00:00:00.000Z`);
    endDate.setUTCDate(endDate.getUTCDate() + 1);
    const endDateString = endDate.toISOString().slice(0, 10).replace(/-/g, "");
    const escape = (value: string) => value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
    const content = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Yamal//Follow-up//EN", "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT", `UID:${task.id}@yamal.local`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`,
      `DTSTART;VALUE=DATE:${date}`, `DTEND;VALUE=DATE:${endDateString}`, `SUMMARY:${escape(task.title)}`,
      `DESCRIPTION:${escape(`Customer: ${payload.customer?.name || "Customer"}`)}`, "END:VEVENT", "END:VCALENDAR"
    ].join("\r\n") + "\r\n";
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="followup-${task.id}.ics"`);
    res.send(content);
  } catch (error) {
    console.error(JSON.stringify({ level: "error", unit: "followup-service", requestId: req.header("X-Request-Id"), message: "Customer lookup failed for calendar export", error: String(error) }));
    res.status(503).json({ error: { code: "UPSTREAM_UNAVAILABLE", message: "Customer information is temporarily unavailable." } });
  }
});

app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(error);
  const statusValue = error !== null && typeof error === "object" && "status" in error ? error.status : undefined;
  const status = typeof statusValue === "number" && statusValue >= 400 && statusValue < 500 ? statusValue : 500;
  console.error(JSON.stringify({ level: "error", unit: "followup-service", requestId: res.getHeader("X-Request-Id"), path: req.path, error: String(error) }));
  res.status(status).json({ error: { code: status === 400 ? "VALIDATION_ERROR" : "INTERNAL_ERROR", message: status === 400 ? "Invalid request body." : "The request could not be completed." } });
});

app.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ level: "info", unit: "followup-service", port })));
