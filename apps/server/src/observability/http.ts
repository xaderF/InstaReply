import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { FastifyInstance } from "fastify";
import { safeEqual } from "../utils/crypto";
import { metrics, registry } from "./metrics";

/** Accept a caller's request ID only if it's short and plain; otherwise make one up. */
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,64}$/;

/** Fastify's genReqId: reuse a valid x-request-id (e.g. from a proxy), else a fresh UUID. */
export function requestIdFor(request: IncomingMessage): string {
  const header = request.headers["x-request-id"];
  const value = Array.isArray(header) ? header[0] : header;
  return value && REQUEST_ID.test(value) ? value : randomUUID();
}

/** Echoes the request ID back, and records every request's route, status and duration. */
export function registerRequestTracking(app: FastifyInstance): void {
  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.addHook("onResponse", async (request, reply) => {
    // The route pattern (/api/drafts/:id), not the URL, so IDs don't explode the label count.
    const route = request.routeOptions.url ?? "unmatched";
    const labels = { method: request.method, route };
    metrics.httpRequests.inc({ ...labels, status: String(reply.statusCode) });
    metrics.httpDuration.observe(labels, reply.elapsedTime / 1000);
  });
}

/**
 * GET /metrics in Prometheus format. Signed-in owners can open it in the browser (the auth
 * guard handles that); scrapers send `Authorization: Bearer <METRICS_TOKEN>` instead.
 */
export function registerMetricsRoute(app: FastifyInstance): void {
  app.get("/metrics", { schema: { hide: true } }, async (_request, reply) => {
    reply.type("text/plain; version=0.0.4; charset=utf-8");
    return registry.render();
  });
}

/** True when the request carries the configured metrics token. */
export function hasMetricsToken(authorization: string | undefined, token: string): boolean {
  if (!token || !authorization?.startsWith("Bearer ")) return false;
  return safeEqual(authorization.slice("Bearer ".length), token);
}
