import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests: the built server (npm run build) in demo mode, against the local test
 * database (TEST_DATABASE_URL, localhost only), driven through Chrome.
 *
 *   npm run build && npm run test:e2e
 */
const PORT = 3199;
const DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:55433/instareply_test?schema=public";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    // The installed Chrome, so no browser download is needed (GitHub's runners have it too).
    channel: "chrome",
    trace: "retain-on-failure"
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome" } },
    {
      name: "phone",
      use: { ...devices["Pixel 7"], channel: "chrome" },
      testMatch: /layout\.spec\.ts/
    }
  ],
  webServer: {
    command: "npx tsx tests/e2e/prepareDb.ts && node dist/apps/server/src/index.js",
    url: `http://localhost:${PORT}/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      NODE_ENV: "development",
      DATABASE_URL,
      TEST_DATABASE_URL: DATABASE_URL,
      DEMO_MODE: "true",
      DEMO_RESET_HOURS: "0",
      LLM_PROVIDER: "none",
      ADMIN_PASSWORD: "e2e-owner-password",
      SESSION_SECRET: "e2e_session_secret_that_is_at_least_32_chars",
      TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
      APP_SECRET: "e2e_app_secret",
      META_VERIFY_TOKEN: "e2e_verify"
    }
  }
});
