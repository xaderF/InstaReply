import { ConnectionStatus, InstagramConnection, PrismaClient } from "@prisma/client";
import type { ConnectionView } from "../http/schemas";
import { decryptSecret, encryptSecret, isEncryptedSecret } from "../utils/crypto";
import { events } from "./events";

/** Connection fields that are safe to return to the browser (never the access token). */
export function toConnectionView(connection: InstagramConnection): ConnectionView {
  return {
    id: connection.id,
    status: connection.status,
    pageId: connection.pageId,
    pageName: connection.pageName,
    igBusinessAccountId: connection.igBusinessAccountId,
    tokenType: connection.tokenType,
    scope: connection.scope,
    lastError: connection.lastError,
    connectedAt: connection.connectedAt?.toISOString() ?? null,
    tokenExpiresAt: connection.tokenExpiresAt?.toISOString() ?? null,
    updatedAt: connection.updatedAt.toISOString(),
    hasAccessToken: Boolean(connection.accessToken)
  };
}

export async function getOrCreateInstagramConnection(
  prisma: PrismaClient
): Promise<InstagramConnection> {
  const existing = await prisma.instagramConnection.findFirst({
    orderBy: { createdAt: "asc" }
  });

  if (existing) return existing;

  return prisma.instagramConnection.create({
    data: {
      status: ConnectionStatus.DISCONNECTED
    }
  });
}

export async function upsertConnectedInstagramConnection(
  prisma: PrismaClient,
  encryptionKey: Buffer,
  input: {
    accessToken: string;
    igBusinessAccountId: string;
    pageId?: string | null;
    pageName?: string | null;
    scope?: string | null;
    tokenType?: string | null;
    /** When the token stops working, if Meta said. */
    tokenExpiresAt?: Date | null;
  }
): Promise<InstagramConnection> {
  const record = await getOrCreateInstagramConnection(prisma);

  const updated = await prisma.instagramConnection.update({
    where: { id: record.id },
    data: {
      status: ConnectionStatus.CONNECTED,
      accessToken: encryptSecret(input.accessToken, encryptionKey),
      igBusinessAccountId: input.igBusinessAccountId,
      pageId: input.pageId ?? null,
      pageName: input.pageName ?? null,
      scope: input.scope ?? null,
      tokenType: input.tokenType ?? null,
      tokenExpiresAt: input.tokenExpiresAt ?? null,
      connectedAt: new Date(),
      lastError: null
    }
  });
  events.emit("connection.updated", { status: updated.status });
  return updated;
}

/**
 * Returns decrypted credentials for the active connection, or null when no account is
 * connected. This is the only place the plaintext token leaves the database layer.
 */
export async function getConnectedCredentials(
  prisma: PrismaClient,
  encryptionKey: Buffer
): Promise<{ accessToken: string; businessAccountId: string } | null> {
  const connected = await prisma.instagramConnection.findFirst({
    where: { status: ConnectionStatus.CONNECTED },
    orderBy: { updatedAt: "desc" }
  });

  if (!connected?.accessToken || !connected.igBusinessAccountId) return null;

  return {
    accessToken: decryptSecret(connected.accessToken, encryptionKey),
    businessAccountId: connected.igBusinessAccountId
  };
}

/**
 * One-time upgrade for rows saved before encryption existed: re-saves any plaintext
 * token in encrypted form. Safe to run on every startup.
 */
export async function encryptLegacyTokens(
  prisma: PrismaClient,
  encryptionKey: Buffer
): Promise<number> {
  const rows = await prisma.instagramConnection.findMany({
    where: { accessToken: { not: null } }
  });

  let updated = 0;
  for (const row of rows) {
    if (!row.accessToken || isEncryptedSecret(row.accessToken)) continue;
    await prisma.instagramConnection.update({
      where: { id: row.id },
      data: { accessToken: encryptSecret(row.accessToken, encryptionKey) }
    });
    updated += 1;
  }

  return updated;
}

export async function markInstagramConnectionError(
  prisma: PrismaClient,
  message: string
): Promise<InstagramConnection> {
  const record = await getOrCreateInstagramConnection(prisma);

  const updated = await prisma.instagramConnection.update({
    where: { id: record.id },
    data: {
      status: ConnectionStatus.ERROR,
      lastError: message
    }
  });
  events.emit("connection.updated", { status: updated.status });
  return updated;
}

/** Saves a renewed access token for the connected account. */
export async function saveRefreshedToken(
  prisma: PrismaClient,
  encryptionKey: Buffer,
  connectionId: string,
  token: { accessToken: string; expiresAt: Date | null }
): Promise<void> {
  await prisma.instagramConnection.update({
    where: { id: connectionId },
    data: {
      accessToken: encryptSecret(token.accessToken, encryptionKey),
      tokenExpiresAt: token.expiresAt,
      lastError: null
    }
  });
  events.emit("connection.updated", { status: ConnectionStatus.CONNECTED });
}

export async function disconnectInstagramConnection(
  prisma: PrismaClient
): Promise<InstagramConnection> {
  const record = await getOrCreateInstagramConnection(prisma);

  const updated = await prisma.instagramConnection.update({
    where: { id: record.id },
    data: {
      status: ConnectionStatus.DISCONNECTED,
      accessToken: null,
      igBusinessAccountId: null,
      pageId: null,
      pageName: null,
      tokenType: null,
      scope: null,
      lastError: null,
      connectedAt: null
    }
  });
  events.emit("connection.updated", { status: updated.status });
  return updated;
}
