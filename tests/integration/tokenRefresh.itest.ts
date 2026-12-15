import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { ConnectionStatus } from "@prisma/client";
import { upsertConnectedInstagramConnection } from "../../apps/server/src/services/connection";
import { refreshConnectionToken, tokenCheckKey } from "../../apps/server/src/services/tokenRefresh";
import { decryptSecret } from "../../apps/server/src/utils/crypto";
import { createTestEnv } from "../helpers/env";
import { createTestPrisma, resetDatabase } from "./db";

const prisma = createTestPrisma();
const silentLogger = { info() {}, warn() {}, error() {} } as never;
const env = createTestEnv({ metaAppId: "app_id", metaAppSecret: "app_secret" });
const NOW = new Date("2026-12-10T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => resetDatabase(prisma));
after(() => prisma.$disconnect());

async function connect(expiresInDays: number | null) {
  await upsertConnectedInstagramConnection(prisma, env.tokenEncryptionKey, {
    accessToken: "old_token",
    igBusinessAccountId: "ig_1",
    tokenExpiresAt: expiresInDays === null ? null : new Date(NOW.getTime() + expiresInDays * DAY)
  });
}

function run(
  exchange: (token: string) => Promise<{ access_token: string; expiresAt: Date | null }>
) {
  return refreshConnectionToken({ prisma, env, logger: silentLogger, now: () => NOW, exchange });
}

const neverCalled = async (): Promise<never> => {
  throw new Error("exchange shouldn't be called");
};

test("does nothing without a connection, an expiry, or when there's plenty of time", async () => {
  assert.equal(await run(neverCalled), "not-connected");
  await connect(null);
  assert.equal(await run(neverCalled), "no-expiry");
  await connect(30);
  assert.equal(await run(neverCalled), "fresh");
});

test("renews a token that expires within a week, storing it encrypted", async () => {
  await connect(3);
  const seen: string[] = [];
  const result = await run(async (token) => {
    seen.push(token);
    return { access_token: "new_token", expiresAt: new Date(NOW.getTime() + 60 * DAY) };
  });

  assert.equal(result, "refreshed");
  assert.deepEqual(seen, ["old_token"]);
  const row = await prisma.instagramConnection.findFirstOrThrow();
  assert.notEqual(row.accessToken, "new_token", "stored encrypted");
  assert.equal(decryptSecret(row.accessToken!, env.tokenEncryptionKey), "new_token");
  assert.equal(row.tokenExpiresAt?.getTime(), NOW.getTime() + 60 * DAY);
  assert.equal(row.status, ConnectionStatus.CONNECTED);
});

test("a failed renewal with time left throws, so the queue retries it", async () => {
  await connect(2);
  await assert.rejects(
    run(async () => {
      throw new Error("Meta is down");
    }),
    /Meta is down/
  );
  const row = await prisma.instagramConnection.findFirstOrThrow();
  assert.equal(row.status, ConnectionStatus.CONNECTED);
});

test("an expired token that can't be renewed asks the owner to reconnect", async () => {
  await connect(-1);
  const result = await run(async () => {
    throw new Error("Session has expired");
  });

  assert.equal(result, "expired");
  const row = await prisma.instagramConnection.findFirstOrThrow();
  assert.equal(row.status, ConnectionStatus.ERROR);
  assert.match(row.lastError ?? "", /Reconnect the account/);
});

test("the schedule key changes every half day, so instances share one check", () => {
  assert.equal(
    tokenCheckKey(new Date("2026-12-10T03:00:00Z")),
    "connection.refreshToken:2026-12-10:am"
  );
  assert.equal(
    tokenCheckKey(new Date("2026-12-10T11:59:59Z")),
    "connection.refreshToken:2026-12-10:am"
  );
  assert.equal(
    tokenCheckKey(new Date("2026-12-10T12:00:00Z")),
    "connection.refreshToken:2026-12-10:pm"
  );
});
