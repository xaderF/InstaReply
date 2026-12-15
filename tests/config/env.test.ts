import assert from "node:assert/strict";
import test from "node:test";
import { loadEnv } from "../../apps/server/src/config/env";

const BASE = {
  DATABASE_URL: "postgresql://local/test",
  APP_SECRET: "secret",
  META_VERIFY_TOKEN: "verify",
  ADMIN_PASSWORD: "correct-horse",
  SESSION_SECRET: "x".repeat(32),
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  OPENAI_API_KEY: "sk-test"
};

test("demo mode is off by default, with a 6-hour reset", () => {
  const env = loadEnv({ ...BASE });
  assert.equal(env.demoMode, false);
  assert.equal(env.demoResetHours, 6);
});

test("DEMO_MODE accepts true/1 and DEMO_RESET_HOURS can turn resets off", () => {
  assert.equal(loadEnv({ ...BASE, DEMO_MODE: "true" }).demoMode, true);
  assert.equal(loadEnv({ ...BASE, DEMO_MODE: "1" }).demoMode, true);
  assert.equal(loadEnv({ ...BASE, DEMO_MODE: "false" }).demoMode, false);
  assert.equal(loadEnv({ ...BASE, DEMO_RESET_HOURS: "0" }).demoResetHours, 0);
});

test("a mistyped DEMO_MODE is rejected rather than silently ignored", () => {
  assert.throws(() => loadEnv({ ...BASE, DEMO_MODE: "yes" }));
});

test("LLM_PROVIDER=none needs no API key", () => {
  const env = loadEnv({ ...BASE, OPENAI_API_KEY: "", LLM_PROVIDER: "none" });
  assert.equal(env.llmProvider, "none");
});
