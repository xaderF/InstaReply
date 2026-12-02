import assert from "node:assert/strict";
import test from "node:test";
import { ConnectionStatus, PrismaClient } from "@prisma/client";
import {
  encryptLegacyTokens,
  getConnectedCredentials,
  upsertConnectedInstagramConnection
} from "../../apps/server/src/services/connection";
import { encryptSecret, isEncryptedSecret } from "../../apps/server/src/utils/crypto";

const KEY = Buffer.alloc(32, 3);

type Row = {
  id: string;
  status: ConnectionStatus;
  accessToken: string | null;
  igBusinessAccountId: string | null;
};

function createPrismaMock(rows: Row[]) {
  const prisma = {
    instagramConnection: {
      findFirst: async ({ where }: { where?: { status?: ConnectionStatus } } = {}) =>
        rows.find((row) => !where?.status || row.status === where.status) ?? null,
      findMany: async () => rows.filter((row) => row.accessToken !== null),
      create: async () => rows[0],
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = rows.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return row;
      }
    }
  };
  return prisma as unknown as PrismaClient;
}

test("connecting stores the token encrypted and credentials come back decrypted", async () => {
  const rows: Row[] = [
    {
      id: "c1",
      status: ConnectionStatus.DISCONNECTED,
      accessToken: null,
      igBusinessAccountId: null
    }
  ];
  const prisma = createPrismaMock(rows);

  await upsertConnectedInstagramConnection(prisma, KEY, {
    accessToken: "EAAB-live-token",
    igBusinessAccountId: "1784"
  });

  assert.ok(isEncryptedSecret(String(rows[0].accessToken)));
  assert.deepEqual(await getConnectedCredentials(prisma, KEY), {
    accessToken: "EAAB-live-token",
    businessAccountId: "1784"
  });
});

test("getConnectedCredentials returns null when nothing is connected", async () => {
  const prisma = createPrismaMock([
    {
      id: "c1",
      status: ConnectionStatus.DISCONNECTED,
      accessToken: null,
      igBusinessAccountId: null
    }
  ]);
  assert.equal(await getConnectedCredentials(prisma, KEY), null);
});

test("encryptLegacyTokens encrypts plaintext rows and leaves encrypted rows alone", async () => {
  const alreadyEncrypted = encryptSecret("new_token", KEY);
  const rows: Row[] = [
    {
      id: "legacy",
      status: ConnectionStatus.CONNECTED,
      accessToken: "old_plain",
      igBusinessAccountId: "1"
    },
    {
      id: "modern",
      status: ConnectionStatus.CONNECTED,
      accessToken: alreadyEncrypted,
      igBusinessAccountId: "2"
    }
  ];
  const prisma = createPrismaMock(rows);

  assert.equal(await encryptLegacyTokens(prisma, KEY), 1);
  assert.ok(isEncryptedSecret(String(rows[0].accessToken)));
  assert.equal(rows[1].accessToken, alreadyEncrypted);
  assert.equal(await encryptLegacyTokens(prisma, KEY), 0);
});
