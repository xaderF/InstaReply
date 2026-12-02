import { FastifyInstance } from "fastify";

/**
 * Baseline security headers on every response. No full Content-Security-Policy yet because
 * the console loads React from esm.sh; `frame-ancestors` alone still blocks clickjacking.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Referrer-Policy": "same-origin"
};

export function registerSecurityHeaders(app: FastifyInstance, options: { hsts: boolean }): void {
  app.addHook("onSend", async (_request, reply, payload) => {
    reply.headers(SECURITY_HEADERS);
    if (options.hsts) {
      reply.header("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
    }
    return payload;
  });
}
