import { FastifyInstance } from "fastify";

/**
 * Baseline security headers on every response. Routes may set a stricter
 * Content-Security-Policy of their own (the console does: see routes/console.ts); this
 * default only blocks framing, because pages like /docs need inline scripts.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Referrer-Policy": "same-origin"
};

export function registerSecurityHeaders(app: FastifyInstance, options: { hsts: boolean }): void {
  app.addHook("onSend", async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!reply.hasHeader(name)) reply.header(name, value);
    }
    if (options.hsts) {
      reply.header("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
    }
    return payload;
  });
}
