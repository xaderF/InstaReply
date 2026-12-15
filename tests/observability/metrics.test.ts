import assert from "node:assert/strict";
import test from "node:test";
import formbody from "@fastify/formbody";
import Fastify from "fastify";
import {
  hasMetricsToken,
  registerMetricsRoute,
  registerRequestTracking,
  requestIdFor
} from "../../apps/server/src/observability/http";
import { metrics, Registry } from "../../apps/server/src/observability/metrics";
import { registerAuth, SESSION_COOKIE } from "../../apps/server/src/plugins/auth";
import { createTestEnv } from "../helpers/env";

test("counters and histograms render in the Prometheus text format", async () => {
  const registry = new Registry();
  const requests = registry.counter("demo_requests_total", "Requests.");
  const latency = registry.histogram("demo_latency_seconds", "Latency.", [0.1, 1]);
  requests.inc({ route: "/a", status: "200" });
  requests.inc({ status: "200", route: "/a" }, 2);
  requests.inc({ route: '/b"quoted"', status: "500" });
  latency.observe({ route: "/a" }, 0.05);
  latency.observe({ route: "/a" }, 0.5);
  latency.observe({ route: "/a" }, 5);

  const text = await registry.render();
  assert.match(text, /# TYPE demo_requests_total counter/);
  assert.match(
    text,
    /demo_requests_total\{route="\/a",status="200"\} 3/,
    "label order doesn't matter"
  );
  assert.match(text, /demo_requests_total\{route="\/b\\"quoted\\"",status="500"\} 1/);
  assert.match(text, /demo_latency_seconds_bucket\{route="\/a",le="0.1"\} 1/);
  assert.match(text, /demo_latency_seconds_bucket\{route="\/a",le="1"\} 2/);
  assert.match(text, /demo_latency_seconds_bucket\{route="\/a",le="\+Inf"\} 3/);
  assert.match(text, /demo_latency_seconds_sum\{route="\/a"\} 5.55/);
  assert.match(text, /demo_latency_seconds_count\{route="\/a"\} 3/);
  assert.match(text, /process_uptime_seconds \d/);
  assert.ok(text.endsWith("\n"));
});

test("a gauge that fails to collect is left out instead of breaking the scrape", async () => {
  const registry = new Registry();
  registry.collectedGauge("ok_gauge", "Fine.", async () => [{ labels: { a: "1" }, value: 7 }]);
  registry.collectedGauge("broken_gauge", "Throws.", async () => {
    throw new Error("database down");
  });
  const text = await registry.render();
  assert.match(text, /ok_gauge\{a="1"\} 7/);
  assert.doesNotMatch(text, /broken_gauge/);
});

test("request IDs: a plain incoming x-request-id is kept, anything else replaced", () => {
  const ask = (value?: string) => requestIdFor({ headers: { "x-request-id": value } } as never);
  assert.equal(ask("abc-123"), "abc-123");
  assert.match(ask("has spaces and <html>"), /^[0-9a-f-]{36}$/);
  assert.match(ask("x".repeat(65)), /^[0-9a-f-]{36}$/);
  assert.match(ask(undefined), /^[0-9a-f-]{36}$/);
});

test("the metrics token is compared exactly, and an empty token never matches", () => {
  assert.equal(hasMetricsToken("Bearer s3cret", "s3cret"), true);
  assert.equal(hasMetricsToken("Bearer wrong", "s3cret"), false);
  assert.equal(hasMetricsToken("s3cret", "s3cret"), false);
  assert.equal(hasMetricsToken("Bearer ", ""), false);
  assert.equal(hasMetricsToken(undefined, "s3cret"), false);
});

async function buildApp(metricsToken: string) {
  const env = createTestEnv({ metricsToken });
  const app = Fastify({ genReqId: requestIdFor });
  registerRequestTracking(app);
  await app.register(formbody);
  await registerAuth(app, { env });
  registerMetricsRoute(app);
  app.get("/api/ping", async () => ({ ok: true }));
  return { app, env };
}

test("/metrics needs a session or the bearer token; responses carry x-request-id", async () => {
  const { app, env } = await buildApp("scrape-token");
  try {
    const anonymous = await app.inject({ method: "GET", url: "/metrics" });
    assert.notEqual(anonymous.statusCode, 200);

    const wrong = await app.inject({
      method: "GET",
      url: "/metrics",
      headers: { authorization: "Bearer nope" }
    });
    assert.notEqual(wrong.statusCode, 200);

    const scraper = await app.inject({
      method: "GET",
      url: "/metrics",
      headers: { authorization: "Bearer scrape-token", "x-request-id": "scrape-1" }
    });
    assert.equal(scraper.statusCode, 200);
    assert.match(String(scraper.headers["content-type"]), /text\/plain; version=0.0.4/);
    assert.equal(scraper.headers["x-request-id"], "scrape-1");
    assert.match(scraper.body, /# TYPE http_requests_total counter/);

    const login = await app.inject({
      method: "POST",
      url: "/login",
      payload: { password: env.adminPassword }
    });
    const cookie = login.cookies.find((c) => c.name === SESSION_COOKIE)!;
    const before = metrics.httpRequests.get({ method: "GET", route: "/api/ping", status: "200" });
    const ping = await app.inject({
      method: "GET",
      url: "/api/ping",
      cookies: { [SESSION_COOKIE]: cookie.value }
    });
    assert.match(String(ping.headers["x-request-id"]), /^[0-9a-f-]{36}$/);
    assert.equal(
      metrics.httpRequests.get({ method: "GET", route: "/api/ping", status: "200" }),
      before + 1,
      "requests are counted by route pattern"
    );
    const owner = await app.inject({
      method: "GET",
      url: "/metrics",
      cookies: { [SESSION_COOKIE]: cookie.value }
    });
    assert.equal(owner.statusCode, 200);
  } finally {
    await app.close();
  }
});

test("without METRICS_TOKEN set, a bearer header grants nothing", async () => {
  const { app } = await buildApp("");
  try {
    const response = await app.inject({
      method: "GET",
      url: "/metrics",
      headers: { authorization: "Bearer " }
    });
    assert.notEqual(response.statusCode, 200);
  } finally {
    await app.close();
  }
});
