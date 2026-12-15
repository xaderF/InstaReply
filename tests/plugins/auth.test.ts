import assert from "node:assert/strict";
import test from "node:test";
import formbody from "@fastify/formbody";
import Fastify, { FastifyInstance } from "fastify";
import { registerAuth, SESSION_COOKIE } from "../../apps/server/src/plugins/auth";
import { createTestEnv } from "../helpers/env";

const env = createTestEnv();

async function buildApp(now: () => number = Date.now): Promise<FastifyInstance> {
  const app = Fastify();
  await app.register(formbody);
  await registerAuth(app, { env, now });

  app.get("/health", async () => ({ ok: true }));
  app.get("/webhook/instagram", async () => "challenge");
  app.get("/app", async () => "console");
  app.get("/api/app/state", async () => ({ ok: true }));
  app.post("/api/app/policy", async () => ({ ok: true }));
  return app;
}

async function login(app: FastifyInstance, password = env.adminPassword, next?: string) {
  const fields: Record<string, string> = { password };
  if (next) fields.next = next;
  return app.inject({
    method: "POST",
    url: "/login",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: new URLSearchParams(fields).toString()
  });
}

function sessionCookieFrom(response: { cookies: Array<{ name: string; value: string }> }) {
  const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE);
  assert.ok(cookie, "expected a session cookie");
  return { [SESSION_COOKIE]: cookie.value };
}

test("public routes work without a session", async () => {
  const app = await buildApp();
  try {
    assert.equal((await app.inject({ url: "/health" })).statusCode, 200);
    assert.equal((await app.inject({ url: "/webhook/instagram" })).statusCode, 200);
    assert.equal((await app.inject({ url: "/login" })).statusCode, 200);
  } finally {
    await app.close();
  }
});

test("protected pages redirect to login and API routes return 401", async () => {
  const app = await buildApp();
  try {
    const page = await app.inject({ url: "/app" });
    assert.equal(page.statusCode, 302);
    assert.equal(page.headers.location, "/login?next=%2Fapp");

    const api = await app.inject({ url: "/api/app/state" });
    assert.equal(api.statusCode, 401);

    const post = await app.inject({ method: "POST", url: "/api/app/policy", payload: {} });
    assert.equal(post.statusCode, 401);

    const unknown = await app.inject({ url: "/not-a-route" });
    assert.equal(
      unknown.statusCode,
      302,
      "unknown paths should not reveal 404 vs 200 before login"
    );
  } finally {
    await app.close();
  }
});

test("wrong password is rejected and sets no session", async () => {
  const app = await buildApp();
  try {
    const response = await login(app, "wrong-password");
    assert.equal(response.statusCode, 401);
    assert.match(response.body, /Incorrect password/);
    assert.equal(
      response.cookies.find((c) => c.name === SESSION_COOKIE),
      undefined
    );
  } finally {
    await app.close();
  }
});

test("correct password sets an httpOnly session that unlocks protected routes", async () => {
  const app = await buildApp();
  try {
    const response = await login(app, env.adminPassword, "/app");
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, "/app");

    const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE);
    assert.ok(cookie?.httpOnly);
    assert.equal(cookie?.sameSite, "Lax");

    const api = await app.inject({ url: "/api/app/state", cookies: sessionCookieFrom(response) });
    assert.equal(api.statusCode, 200);
  } finally {
    await app.close();
  }
});

test("forged or tampered session cookies are rejected", async () => {
  const app = await buildApp();
  try {
    const forged = await app.inject({
      url: "/api/app/state",
      cookies: { [SESSION_COOKIE]: String(Date.now() + 1_000_000) }
    });
    assert.equal(forged.statusCode, 401);

    const valid = sessionCookieFrom(await login(app));
    const tampered = { [SESSION_COOKIE]: valid[SESSION_COOKIE].replace(/^\d/, "9") };
    const response = await app.inject({ url: "/api/app/state", cookies: tampered });
    assert.equal(response.statusCode, 401);
  } finally {
    await app.close();
  }
});

test("sessions expire", async () => {
  let clock = 1_000_000;
  const app = await buildApp(() => clock);
  try {
    const cookies = sessionCookieFrom(await login(app));
    assert.equal((await app.inject({ url: "/api/app/state", cookies })).statusCode, 200);

    clock += 13 * 60 * 60 * 1000;
    assert.equal((await app.inject({ url: "/api/app/state", cookies })).statusCode, 401);
  } finally {
    await app.close();
  }
});

test("login only redirects to same-site paths", async () => {
  const app = await buildApp();
  try {
    const external = await login(app, env.adminPassword, "https://evil.example.com");
    assert.equal(external.headers.location, "/app");

    const protocolRelative = await login(app, env.adminPassword, "//evil.example.com");
    assert.equal(protocolRelative.headers.location, "/app");
  } finally {
    await app.close();
  }
});

test("login is rate limited after repeated failures", async () => {
  const app = await buildApp();
  try {
    for (let i = 0; i < 5; i += 1) {
      assert.equal((await login(app, "nope")).statusCode, 401);
    }
    const blocked = await login(app, env.adminPassword);
    assert.equal(blocked.statusCode, 429);
  } finally {
    await app.close();
  }
});

test("logout clears the session cookie", async () => {
  const app = await buildApp();
  try {
    const cookies = sessionCookieFrom(await login(app));
    const response = await app.inject({ method: "POST", url: "/logout", cookies });
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, "/login");

    const cleared = response.cookies.find((c) => c.name === SESSION_COOKIE);
    assert.equal(cleared?.value, "");
  } finally {
    await app.close();
  }
});

test("the login page escapes the next parameter", async () => {
  const app = await buildApp();
  try {
    const response = await app.inject({ url: '/login?next=/app"><script>alert(1)</script>' });
    assert.equal(response.statusCode, 200);
    assert.ok(!response.body.includes("<script>alert(1)</script>"));
  } finally {
    await app.close();
  }
});

// ---- demo mode ----

async function buildDemoApp(demoMode: boolean): Promise<FastifyInstance> {
  const app = Fastify();
  await app.register(formbody);
  await registerAuth(app, { env: { ...env, demoMode } });
  app.get("/app", async () => "console");
  return app;
}

test("demo mode: the login page offers one-click access that starts a session", async () => {
  const app = await buildDemoApp(true);
  try {
    const page = await app.inject({ url: "/login?next=/app/inbox" });
    assert.match(page.body, /Explore the demo/);
    assert.match(page.body, /action="\/login\/demo"/);

    const enter = await app.inject({
      method: "POST",
      url: "/login/demo",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "next=%2Fapp%2Finbox"
    });
    assert.equal(enter.statusCode, 302);
    assert.equal(enter.headers.location, "/app/inbox");

    const console = await app.inject({ url: "/app", cookies: sessionCookieFrom(enter) });
    assert.equal(console.statusCode, 200);
  } finally {
    await app.close();
  }
});

test("demo sign-in still refuses off-site redirects", async () => {
  const app = await buildDemoApp(true);
  try {
    const enter = await app.inject({
      method: "POST",
      url: "/login/demo",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "next=%2F%2Fevil.example"
    });
    assert.equal(enter.headers.location, "/app");
  } finally {
    await app.close();
  }
});

test("outside demo mode there is no password-free sign-in", async () => {
  const app = await buildDemoApp(false);
  try {
    const page = await app.inject({ url: "/login" });
    assert.doesNotMatch(page.body, /Explore the demo/);

    const enter = await app.inject({ method: "POST", url: "/login/demo" });
    assert.equal(enter.statusCode, 404);
    assert.equal(
      enter.cookies.find((c) => c.name === SESSION_COOKIE),
      undefined,
      "no session cookie"
    );
  } finally {
    await app.close();
  }
});
