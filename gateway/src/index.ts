import express, { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { aggregateHome, DealSummary, HomeCustomer, HomeFollowup } from "./home";

const port = Number(process.env.PORT || 3000);
const upstreams: Record<string, string> = {
  extraction: process.env.EXTRACTION_URL || "http://localhost:4001",
  customer: process.env.CUSTOMER_URL || "http://localhost:4002",
  deal: process.env.DEAL_URL || "http://localhost:4003",
  followup: process.env.FOLLOWUP_URL || "http://localhost:4004",
  interaction: process.env.INTERACTION_URL || "http://localhost:4005"
};
const app = express();
app.use((req, res, next) => {
  const requestId = req.header("X-Request-Id") || randomUUID();
  res.setHeader("X-Request-Id", requestId);
  res.locals.requestId = requestId;
  const startedAt = Date.now();
  res.on("finish", () => console.log(JSON.stringify({ level: "info", unit: "gateway", requestId, method: req.method, path: req.path, statusCode: res.statusCode, durationMs: Date.now() - startedAt })));
  next();
});
app.use(express.json({ limit: "64kb" }));

async function requestJson<T>(base: string, path: string, requestId: string): Promise<T | null> {
  try {
    const response = await fetch(`${base}${path}`, { headers: { "X-Request-Id": requestId }, signal: AbortSignal.timeout(1500) });
    if (!response.ok) {
      console.warn(JSON.stringify({ level: "warn", unit: "gateway", requestId, upstream: base, path, statusCode: response.status }));
      return null;
    }
    return await response.json() as T;
  } catch (error) {
    console.warn(JSON.stringify({ level: "warn", unit: "gateway", requestId, upstream: base, path, error: String(error) }));
    return null;
  }
}

app.get("/api/health", async (_req, res) => {
  const requestId = res.locals.requestId as string;
  const statuses = await Promise.all(Object.entries(upstreams).map(async ([name, base]) => {
    const data = await requestJson<{ unit?: string; version?: string }>(base, "/health", requestId);
    return [name, data ? { status: "ok", unit: data.unit, version: data.version } : { status: "unavailable" }] as const;
  }));
  res.json({ status: "ok", unit: "gateway", services: Object.fromEntries(statuses) });
});

app.get("/api/modules", async (_req, res) => {
  const requestId = res.locals.requestId as string;
  const manifests = await Promise.all(Object.entries(upstreams).map(async ([name, base]) => {
    const manifest = await requestJson<Record<string, unknown>>(base, "/manifest", requestId);
    return manifest ? [name, manifest] as const : null;
  }));
  res.json({ modules: Object.fromEntries(manifests.filter((item): item is NonNullable<typeof item> => item !== null)) });
});

app.get("/api/home", async (_req, res) => {
  const requestId = res.locals.requestId as string;
  const [customersPayload, dealSummary, followupsPayload] = await Promise.all([
    requestJson<{ customers?: HomeCustomer[] }>(upstreams.customer, "/customers", requestId),
    requestJson<DealSummary>(upstreams.deal, "/deals/summary", requestId),
    requestJson<{ followups?: HomeFollowup[] }>(upstreams.followup, "/followups?status=pending", requestId)
  ]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  res.json(aggregateHome(customersPayload, dealSummary, followupsPayload, today));
});

const routeMap: Array<[string, keyof typeof upstreams, string]> = [
  ["/api/extract", "extraction", "/extract"],
  ["/api/customers", "customer", "/customers"],
  ["/api/deals", "deal", "/deals"],
  ["/api/followups", "followup", "/followups"],
  ["/api/interactions", "interaction", "/interactions"]
];

async function proxy(req: Request, res: Response, upstreamName: keyof typeof upstreams, targetPrefix: string, prefixLength: number) {
  const suffix = req.originalUrl.slice(prefixLength);
  const url = `${upstreams[upstreamName]}${targetPrefix}${suffix}`;
  const headers: Record<string, string> = { "X-Request-Id": res.locals.requestId as string };
  const incomingIdempotencyKey = req.header("Idempotency-Key");
  if (incomingIdempotencyKey) headers["Idempotency-Key"] = incomingIdempotencyKey;
  const body = ["GET", "HEAD"].includes(req.method) ? undefined : JSON.stringify(req.body ?? {});
  if (body) headers["Content-Type"] = req.header("Content-Type") || "application/json";
  try {
    const upstream = await fetch(url, { method: req.method, headers, body, signal: AbortSignal.timeout(10000) });
    res.status(upstream.status);
    const contentType = upstream.headers.get("content-type");
    const contentDisposition = upstream.headers.get("content-disposition");
    if (contentType) res.setHeader("Content-Type", contentType);
    if (contentDisposition) res.setHeader("Content-Disposition", contentDisposition);
    const responseBody = Buffer.from(await upstream.arrayBuffer());
    res.send(responseBody);
  } catch (error) {
    console.error(JSON.stringify({ level: "error", unit: "gateway", requestId: res.locals.requestId, route: req.originalUrl, error: String(error) }));
    res.status(503).json({ error: { code: "UPSTREAM_UNAVAILABLE", message: "This feature is temporarily unavailable. Please retry." } });
  }
}

for (const [prefix, upstream, target] of routeMap) {
  app.use(prefix, (req, res) => proxy(req, res, upstream, target, prefix.length));
}

app.use("/api", (_req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "API route not found." } }));
const webDist = resolve(__dirname, "../../web/dist");
app.use(express.static(webDist));
app.get("*", (_req, res) => res.sendFile(resolve(webDist, "index.html")));
app.use((error: unknown, req: Request, res: Response, _next: express.NextFunction) => {
  console.error(JSON.stringify({ level: "error", unit: "gateway", requestId: res.locals.requestId, route: req.originalUrl, error: String(error) }));
  res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid request." } });
});

app.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ level: "info", unit: "gateway", port })));
