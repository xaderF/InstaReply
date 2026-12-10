import assert from "node:assert/strict";
import test from "node:test";
import formbody from "@fastify/formbody";
import { PrismaClient } from "@prisma/client";
import Fastify from "fastify";
import { registerApiDocs } from "../../apps/server/src/http/docs";
import { registerHttp } from "../../apps/server/src/http/setup";
import { registerAuth } from "../../apps/server/src/plugins/auth";
import { registerApiRoutes } from "../../apps/server/src/routes/api";
import { registerDraftRoutes } from "../../apps/server/src/routes/drafts";
import { createTestEnv } from "../helpers/env";
import { StaticRulesService } from "../../apps/server/src/services/rules";

async function buildApp() {
  const env = createTestEnv();
  const app = Fastify();
  registerHttp(app);
  await app.register(formbody);
  await registerAuth(app, { env });
  await registerApiDocs(app);

  // Building the spec never touches these.
  const prisma = {} as PrismaClient;
  const ig = { sendMessage: async () => ({ messageId: "x", latencyMs: 0 }) };
  registerApiRoutes(app, { prisma, ig, env, logger: app.log });
  registerDraftRoutes(app, {
    prisma,
    ig,
    env,
    logger: app.log,
    rules: new StaticRulesService([]),
    llm: {
      generateDraft: async () => ({
        intent: "unknown",
        confidence: 0,
        reply: "",
        needs_human_approval: true
      })
    }
  });
  await app.ready();
  return app;
}

test("the OpenAPI spec documents the JSON API from the Zod schemas", async () => {
  const app = await buildApp();
  try {
    const response = await app.inject({ url: "/docs/json" });
    assert.equal(response.statusCode, 200, "docs are public");
    const spec = response.json();

    assert.equal(spec.info.title, "InstaReply API");
    assert.ok(spec.paths["/api/drafts"].get);
    assert.ok(spec.paths["/api/drafts/{id}/approve"].post);
    assert.ok(spec.paths["/api/app/state"].get);
    assert.equal(spec.paths["/login"], undefined, "pages and auth routes are hidden");

    const list = spec.paths["/api/drafts"].get;
    assert.deepEqual(list.tags, ["inbox"]);
    const statusParam = list.parameters.find((p: { name: string }) => p.name === "status");
    assert.ok(statusParam.schema.enum.includes("PENDING"), "enums come from Prisma");

    const approveBody = JSON.stringify(spec.paths["/api/drafts/{id}/approve"].post);
    assert.match(approveBody, /"maxLength":1000/);

    assert.deepEqual(spec.components.securitySchemes.session, {
      type: "apiKey",
      in: "cookie",
      name: "ir_session"
    });
  } finally {
    await app.close();
  }
});

test("public docs don't make the API public", async () => {
  const app = await buildApp();
  try {
    assert.equal((await app.inject({ url: "/docs" })).statusCode < 400, true);
    assert.equal((await app.inject({ url: "/api/drafts" })).statusCode, 401);
    assert.equal((await app.inject({ url: "/docsx" })).statusCode, 302, "prefix match is exact");
  } finally {
    await app.close();
  }
});
