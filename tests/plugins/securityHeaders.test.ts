import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import {
  registerSecurityHeaders,
  SECURITY_HEADERS
} from "../../apps/server/src/plugins/securityHeaders";

test("security headers are set on every response; HSTS only when enabled", async () => {
  for (const hsts of [false, true]) {
    const app = Fastify();
    registerSecurityHeaders(app, { hsts });
    app.get("/ok", async () => ({ ok: true }));

    try {
      for (const url of ["/ok", "/missing"]) {
        const response = await app.inject({ url });
        for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
          assert.equal(response.headers[name.toLowerCase()], value, `${name} on ${url}`);
        }
        assert.equal(Boolean(response.headers["strict-transport-security"]), hsts);
      }
    } finally {
      await app.close();
    }
  }
});
