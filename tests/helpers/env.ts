import { Env } from "../../apps/server/src/config/env";

/** A complete, valid Env for tests. Override only what a test cares about. */
export function createTestEnv(overrides: Partial<Env> = {}): Env {
  return {
    isProduction: false,
    demoMode: false,
    demoResetHours: 0,
    queueDriver: "memory",
    metricsToken: "",
    port: 3000,
    databaseUrl: "postgresql://local/test",
    appSecret: "app_secret",
    metaVerifyToken: "verify_token",
    metaAccessToken: "meta_token",
    metaIgBusinessAccountId: "ig_biz_id",
    metaAppId: "",
    metaAppSecret: "",
    metaAppRedirectUri: "",
    adminPassword: "correct-horse-battery",
    sessionSecret: "test_session_secret_that_is_at_least_32_chars",
    tokenEncryptionKey: Buffer.alloc(32, 7),
    llmProvider: "openai",
    openaiApiKey: "openai_key",
    openaiModel: "gpt-4.1-mini",
    anthropicApiKey: "anthropic_key",
    anthropicModel: "claude-opus-5-5",
    llmPrices: null,
    ...overrides
  };
}
