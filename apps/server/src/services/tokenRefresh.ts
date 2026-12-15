import { ConnectionStatus, PrismaClient } from "@prisma/client";
import type { FastifyBaseLogger } from "fastify";
import type { Env } from "../config/env";
import { decryptSecret } from "../utils/crypto";
import { toErrorMessage } from "../utils/errors";
import { markInstagramConnectionError, saveRefreshedToken } from "./connection";
import { exchangeForLongLivedToken, isOauthConfigured, type MetaToken } from "./metaOauth";

/** Renew once the token has less than this left. */
export const REFRESH_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;

export type TokenRefreshDeps = {
  prisma: PrismaClient;
  env: Env;
  logger: FastifyBaseLogger;
  now?: () => Date;
  /** Swappable for tests. */
  exchange?: (accessToken: string) => Promise<MetaToken>;
};

export type TokenRefreshResult = "not-connected" | "no-expiry" | "fresh" | "refreshed" | "expired";

/**
 * The scheduled job: renews the connected account's Meta token when it's close to expiring.
 * Throws when a renewal fails while there's still time (so the queue retries it); once the
 * token has actually expired, marks the connection as needing a reconnect instead.
 */
export async function refreshConnectionToken(deps: TokenRefreshDeps): Promise<TokenRefreshResult> {
  const now = deps.now?.() ?? new Date();
  const connection = await deps.prisma.instagramConnection.findFirst({
    where: { status: ConnectionStatus.CONNECTED, accessToken: { not: null } },
    orderBy: { updatedAt: "desc" }
  });
  if (!connection?.accessToken) return "not-connected";
  // Manually pasted tokens: we don't know when they expire, or have the app secret to renew.
  if (!connection.tokenExpiresAt || !isOauthConfigured(deps.env)) return "no-expiry";

  const left = connection.tokenExpiresAt.getTime() - now.getTime();
  if (left > REFRESH_WITHIN_MS) return "fresh";

  const exchange =
    deps.exchange ??
    ((accessToken: string) =>
      exchangeForLongLivedToken({
        appId: deps.env.metaAppId.trim(),
        appSecret: deps.env.metaAppSecret.trim(),
        accessToken,
        now
      }));

  try {
    const token = await exchange(
      decryptSecret(connection.accessToken, deps.env.tokenEncryptionKey)
    );
    await saveRefreshedToken(deps.prisma, deps.env.tokenEncryptionKey, connection.id, {
      accessToken: token.access_token,
      expiresAt: token.expiresAt
    });
    deps.logger.info({ expiresAt: token.expiresAt }, "Renewed the Instagram access token");
    return "refreshed";
  } catch (error) {
    if (left <= 0) {
      await markInstagramConnectionError(
        deps.prisma,
        "Instagram access expired and couldn't be renewed. Reconnect the account."
      );
      deps.logger.error({ error: toErrorMessage(error) }, "Instagram access token expired");
      return "expired";
    }
    throw error;
  }
}

/** Twice a day is plenty for a token checked a week ahead. */
export const TOKEN_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;

/** One key per half-day, so several server instances enqueue a single check between them. */
export function tokenCheckKey(now: Date): string {
  const half = now.getUTCHours() < 12 ? "am" : "pm";
  return `connection.refreshToken:${now.toISOString().slice(0, 10)}:${half}`;
}
