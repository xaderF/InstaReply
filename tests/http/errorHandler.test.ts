import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { ConflictError, WindowClosedError } from "../../apps/server/src/http/errors";
import { registerHttp } from "../../apps/server/src/http/setup";

function buildApp() {
  const app = Fastify();
  registerHttp(app);
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.post(
    "/echo",
    {
      schema: {
        body: z.object({ name: z.string().trim().min(1), count: z.number().int().default(1) }),
        response: { 200: z.object({ name: z.string(), count: z.number() }) }
      }
    },
    async (request) => ({ ...request.body, secret: "must not leak" })
  );
  typed.get("/conflict", async () => {
    throw new ConflictError("Draft already handled");
  });
  typed.get("/expired", async () => {
    throw new WindowClosedError();
  });
  typed.get("/boom", async () => {
    throw new Error("database password is hunter2");
  });
  return app;
}

test("valid bodies are parsed with defaults; response fields outside the schema are dropped", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({
      method: "POST",
      url: "/echo",
      payload: { name: "  sam " }
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { name: "sam", count: 1 });
  } finally {
    await app.close();
  }
});

test("invalid bodies return 400 validation_failed with field paths", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({
      method: "POST",
      url: "/echo",
      payload: { name: " ", count: 1.5 }
    });
    assert.equal(response.statusCode, 400);
    const { error } = response.json();
    assert.equal(error.code, "validation_failed");
    assert.deepEqual(error.details.map((d: { path: string }) => d.path).sort(), [
      "/count",
      "/name"
    ]);
  } finally {
    await app.close();
  }
});

test("AppErrors map to their status and code", async () => {
  const app = buildApp();
  try {
    const conflict = await app.inject({ url: "/conflict" });
    assert.equal(conflict.statusCode, 409);
    assert.deepEqual(conflict.json(), {
      error: { code: "conflict", message: "Draft already handled" }
    });

    const expired = await app.inject({ url: "/expired" });
    assert.equal(expired.statusCode, 422);
    assert.equal(expired.json().error.code, "window_closed");
  } finally {
    await app.close();
  }
});

test("unexpected errors return a generic 500 without internal details", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({ url: "/boom" });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.json(), {
      error: { code: "internal", message: "Something went wrong" }
    });
    assert.ok(!response.body.includes("hunter2"));
  } finally {
    await app.close();
  }
});

test("malformed JSON and unknown routes use the same error shape", async () => {
  const app = buildApp();
  try {
    const malformed = await app.inject({
      method: "POST",
      url: "/echo",
      headers: { "content-type": "application/json" },
      payload: "{not json"
    });
    assert.equal(malformed.statusCode, 400);
    assert.equal(malformed.json().error.code, "bad_request");

    const missing = await app.inject({ url: "/nope" });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.json().error.code, "not_found");
  } finally {
    await app.close();
  }
});
