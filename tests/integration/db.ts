import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * Real-Postgres helpers for integration tests (`*.itest.ts`).
 *
 * Uses TEST_DATABASE_URL, defaulting to the docker-compose.test.yml database. It refuses any
 * host other than localhost, because resetDatabase() deletes every row.
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:55433/instareply_test?schema=public";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

let migrated = false;

export function assertLocalDatabase(url: string): void {
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Integration tests delete all data, so they only run against localhost (got "${host}").`
    );
  }
}

/** Applies migrations once per test process and returns a client for the test database. */
export function createTestPrisma(): PrismaClient {
  assertLocalDatabase(TEST_DATABASE_URL);

  if (!migrated) {
    execFileSync("npx", ["prisma", "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: "pipe"
    });
    migrated = true;
  }

  return new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
}

/** Empties every table except Prisma's migration history. */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length === 0) return;

  const list = tables.map(({ tablename }) => `"public"."${tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

/**
 * Re-runs the rule seed from migration 4_reply_rules (resetDatabase empties it), so tests use
 * exactly the rules a fresh deploy gets.
 */
export async function seedDefaultRules(prisma: PrismaClient): Promise<void> {
  const sql = readFileSync(
    path.resolve(__dirname, "../../prisma/migrations/4_reply_rules/migration.sql"),
    "utf8"
  );
  const insert = sql.slice(sql.indexOf('INSERT INTO "ReplyRule"'));
  await prisma.$executeRawUnsafe(insert);
}
