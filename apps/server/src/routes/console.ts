import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import { FastifyInstance, FastifyReply } from "fastify";

/**
 * Serves the web console (apps/web, built with Vite) under /app. Every /app/* page returns
 * index.html and the React router takes it from there. All of it sits behind the session check.
 *
 * In development you can instead run `npm run web:dev` and open http://localhost:5173/app/,
 * which reloads on save and forwards API calls here.
 */

/**
 * apps/web/dist, found relative to this file: from source (apps/server/src/routes) and from the
 * compiled server (dist/apps/server/src/routes).
 */
export const WEB_DIST_CANDIDATES = [
  path.resolve(__dirname, "../../../web/dist"),
  path.resolve(__dirname, "../../../../../apps/web/dist")
];

export function findWebDist(candidates: string[] = WEB_DIST_CANDIDATES): string | null {
  return candidates.find((dir) => existsSync(path.join(dir, "index.html"))) ?? null;
}

/**
 * The console loads nothing from other origins, so it can have a strict policy: no inline or
 * third-party scripts, API calls only to this server.
 */
export const CONSOLE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // Customer profile pictures come from Instagram's CDNs.
  "img-src 'self' data: https://*.fbcdn.net https://*.cdninstagram.com",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");

type ConsoleRouteOptions = {
  /** Where the built console is; defaults to findWebDist(). null = not built. */
  webDist?: string | null;
  /** Read index.html once (production) instead of on every request (so a rebuild shows up). */
  cacheIndex?: boolean;
};

export async function registerConsoleRoutes(
  app: FastifyInstance,
  options: ConsoleRouteOptions = {}
): Promise<void> {
  // Old URLs from before the console was rebuilt.
  app.get("/app-react", async (_request, reply) => reply.redirect("/app"));
  app.get("/admin", async (_request, reply) => reply.redirect("/app"));

  const webDist = options.webDist === undefined ? findWebDist() : options.webDist;
  if (!webDist) {
    const notBuilt = async (_request: unknown, reply: FastifyReply) =>
      reply
        .code(503)
        .type("text/html")
        .send(
          "<h1>The console hasn't been built yet</h1>" +
            "<p>Run <code>npm run build</code>, or <code>npm run web:dev</code> and open " +
            '<a href="http://localhost:5173/app/">localhost:5173/app/</a>.</p>'
        );
    app.get("/app", notBuilt);
    app.get("/app/*", notBuilt);
    return;
  }

  // Hashed file names change on every build, so assets can be cached forever.
  await app.register(fastifyStatic, {
    root: path.join(webDist, "assets"),
    prefix: "/app/assets/",
    decorateReply: false,
    index: false,
    maxAge: "365d",
    immutable: true
  });

  const indexPath = path.join(webDist, "index.html");
  let cached: Promise<string> | undefined;
  const loadIndex = () => {
    if (!options.cacheIndex) return readFile(indexPath, "utf8");
    cached ??= readFile(indexPath, "utf8");
    return cached;
  };

  const sendIndex = async (_request: unknown, reply: FastifyReply) =>
    reply
      .header("cache-control", "no-cache")
      .header("content-security-policy", CONSOLE_CSP)
      .type("text/html")
      .send(await loadIndex());

  app.get("/app", sendIndex);
  app.get("/app/*", sendIndex);
}
