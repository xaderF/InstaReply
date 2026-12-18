import { hasMetricsToken } from "../observability/http";
import cookie from "@fastify/cookie";
import { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Env } from "../config/env";
import { safeEqual } from "../utils/crypto";
import { escapeHtml } from "../utils/html";
import { errorBody } from "../http/errorHandler";

/**
 * Single-operator auth: one password (ADMIN_PASSWORD) unlocks the console.
 *
 * The session is a signed, httpOnly cookie holding its own expiry timestamp. The HMAC
 * signature (keyed by SESSION_SECRET) means the browser can't forge or extend it, and no
 * server-side session store is needed. SameSite=Lax keeps the cookie off cross-site
 * POSTs, which is the CSRF protection for the JSON API.
 *
 * Routes are protected by default; only the paths in PUBLIC_ROUTES skip the check.
 */
export const SESSION_COOKIE = "ir_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const PUBLIC_ROUTES = new Set(["/health", "/webhook/instagram", "/login", "/login/demo"]);

/** The API docs (http/docs.ts) are public; the endpoints they describe are not. */
const PUBLIC_PREFIXES = ["/docs"];

const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

type AuthOptions = {
  env: Pick<Env, "adminPassword" | "sessionSecret" | "isProduction"> &
    Partial<Pick<Env, "demoMode" | "metricsToken">>;
  now?: () => number;
};

export async function registerAuth(app: FastifyInstance, options: AuthOptions): Promise<void> {
  const { env } = options;
  const now = options.now ?? Date.now;
  const failedLogins = new Map<string, { count: number; resetAt: number }>();

  await app.register(cookie, { secret: env.sessionSecret });

  const isAuthenticated = (request: FastifyRequest): boolean => {
    const raw = request.cookies[SESSION_COOKIE];
    if (!raw) return false;

    const unsigned = request.unsignCookie(raw);
    if (!unsigned.valid || !unsigned.value) return false;

    const expiresAt = Number(unsigned.value);
    return Number.isFinite(expiresAt) && expiresAt > now();
  };

  app.addHook("onRequest", async (request, reply) => {
    const route = request.routeOptions.url;
    if (route && isPublicRoute(route)) return;
    if (isAuthenticated(request)) return;
    // Metrics scrapers can't sign in; they present METRICS_TOKEN instead.
    if (
      route === "/metrics" &&
      hasMetricsToken(request.headers.authorization, env.metricsToken ?? "")
    ) {
      return;
    }

    if (request.url.startsWith("/api/")) {
      return reply.code(401).send(errorBody("unauthorized", "Not signed in"));
    }

    if (request.method === "GET") {
      const next = encodeURIComponent(request.url);
      return reply.redirect(`/login?next=${next}`);
    }

    return reply.code(401).send(errorBody("unauthorized", "Not signed in"));
  });

  app.get<{ Querystring: { next?: string; error?: string } }>("/login", async (request, reply) => {
    if (isAuthenticated(request)) {
      return reply.redirect(safeNextPath(request.query.next));
    }

    reply
      .type("text/html")
      .send(renderLoginPage(safeNextPath(request.query.next), request.query.error, env.demoMode));
  });

  const startSession = (reply: FastifyReply) =>
    reply.setCookie(SESSION_COOKIE, String(now() + SESSION_TTL_MS), {
      signed: true,
      httpOnly: true,
      sameSite: "lax",
      secure: env.isProduction,
      path: "/",
      maxAge: Math.floor(SESSION_TTL_MS / 1000)
    });

  // Public demo: anyone can look around without the password. (Account settings are locked
  // and nothing is sent to Instagram in demo mode; see routes/api.ts and services/ig.ts.)
  app.post<{ Body: { next?: string } }>("/login/demo", async (request, reply) => {
    if (!env.demoMode) return reply.code(404).send(errorBody("not_found", "Not found"));
    startSession(reply);
    return reply.redirect(safeNextPath(request.body?.next));
  });

  app.post<{ Body: { password?: string; next?: string } }>("/login", async (request, reply) => {
    const next = safeNextPath(request.body?.next);
    const key = request.ip;
    const attempt = failedLogins.get(key);

    if (attempt && attempt.resetAt > now() && attempt.count >= LOGIN_MAX_FAILURES) {
      return reply
        .code(429)
        .type("text/html")
        .send(
          renderLoginPage(next, "Too many attempts. Try again in a few minutes.", env.demoMode)
        );
    }

    if (!safeEqual(request.body?.password ?? "", env.adminPassword)) {
      const current =
        attempt && attempt.resetAt > now()
          ? attempt
          : { count: 0, resetAt: now() + LOGIN_WINDOW_MS };
      current.count += 1;
      failedLogins.set(key, current);
      pruneExpired(failedLogins, now());

      return reply
        .code(401)
        .type("text/html")
        .send(renderLoginPage(next, "Incorrect password.", env.demoMode));
    }

    failedLogins.delete(key);
    startSession(reply);
    return reply.redirect(next);
  });

  app.post("/logout", async (_request, reply: FastifyReply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.redirect("/login");
  });
}

/** Keeps the in-memory failure map from growing without bound. */
function pruneExpired(
  entries: Map<string, { count: number; resetAt: number }>,
  nowMs: number
): void {
  if (entries.size < 1000) return;
  for (const [key, entry] of entries) {
    if (entry.resetAt <= nowMs) entries.delete(key);
  }
}

/** Only allow same-site relative redirects, so `?next=` can't send users to another domain. */
function safeNextPath(next: string | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return "/app";
  }
  return next;
}

function renderLoginPage(next: string, error?: string, demo = false): string {
  const demoBlock = demo
    ? `<form method="post" action="/login/demo" class="demo">
      <h1>InstaReply demo</h1>
      <p>An Instagram DM assistant with made-up customers. Nothing is sent to Instagram, and the data resets regularly.</p>
      <input type="hidden" name="next" value="${escapeHtml(next)}" />
      <button type="submit">Explore the demo</button>
    </form>
    <p class="or">or sign in as the owner</p>`
    : "";
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Sign in · InstaReply</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0; min-height: 100vh; display: grid; place-items: center;
        font-family: "Avenir Next", "Segoe UI", "Noto Sans", sans-serif; color: #22233a;
        background: linear-gradient(160deg, #fff7fd, #f5f8ff);
      }
      form {
        width: min(360px, 92vw); padding: 28px; border-radius: 16px; background: #fff;
        border: 1px solid rgba(36, 36, 64, 0.14); box-shadow: 0 12px 32px rgba(36, 36, 64, 0.08);
      }
      h1 { margin: 0 0 4px; font-size: 1.4rem; }
      p { margin: 0 0 18px; color: #5e5f76; }
      label { display: block; font-weight: 600; margin-bottom: 6px; }
      input[type=password] {
        width: 100%; padding: 10px 12px; border-radius: 10px; font-size: 1rem;
        border: 1px solid rgba(36, 36, 64, 0.2); margin-bottom: 14px;
      }
      button {
        width: 100%; padding: 10px; border: 0; border-radius: 10px; font-size: 1rem; cursor: pointer;
        color: #fff; background: linear-gradient(120deg, #7b2ff7, #f63795);
      }
      .error { color: #c83a4b; margin-bottom: 12px; }
      .stack { display: grid; gap: 14px; justify-items: center; }
      .or { margin: 0; font-size: 0.9rem; }
    </style>
  </head>
  <body>
    <div class="stack">
    ${demoBlock}
    <form method="post" action="/login">
      <h1>InstaReply</h1>
      <p>Sign in to the console.</p>
      ${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}
      <input type="hidden" name="next" value="${escapeHtml(next)}" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required autofocus />
      <button type="submit">Sign in</button>
    </form>
    </div>
  </body>
</html>`;
}

function isPublicRoute(route: string): boolean {
  return (
    PUBLIC_ROUTES.has(route) ||
    PUBLIC_PREFIXES.some((prefix) => route === prefix || route.startsWith(`${prefix}/`))
  );
}
