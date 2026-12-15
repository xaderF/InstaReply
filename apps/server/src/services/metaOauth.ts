import { Env } from "../config/env";
import { GRAPH_BASE_URL, GRAPH_VERSION, META_REQUEST_TIMEOUT_MS } from "./metaGraph";

/** Helpers for Meta's OAuth flow (Facebook Login → Page → Instagram business account). */

export const OAUTH_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "instagram_business_basic",
  "instagram_business_manage_messages"
];

type MetaTokenResponse = {
  access_token?: string;
  token_type?: string;
  scope?: string;
  /** Seconds until the token expires. */
  expires_in?: number;
};

export type MetaToken = {
  access_token: string;
  token_type?: string;
  scope?: string;
  /** Null when Meta didn't say (some tokens don't expire). */
  expiresAt: Date | null;
};

function expiresAtFrom(body: MetaTokenResponse, now: Date): Date | null {
  const seconds = Number(body.expires_in);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(now.getTime() + seconds * 1000) : null;
}

type MetaAccountsResponse = {
  data?: Array<{
    id?: string;
    name?: string;
    instagram_business_account?: {
      id?: string;
      username?: string;
    };
  }>;
};

export function isOauthConfigured(env: Env): boolean {
  return env.metaAppId.trim().length > 0 && env.metaAppSecret.trim().length > 0;
}

export function buildAuthorizeUrl(env: Env, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: env.metaAppId.trim(),
    redirect_uri: redirectUri,
    response_type: "code",
    scope: OAUTH_SCOPES.join(","),
    state
  });

  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
}

export async function exchangeCodeForToken(input: {
  appId: string;
  appSecret: string;
  code: string;
  redirectUri: string;
}): Promise<MetaToken> {
  const params = new URLSearchParams({
    client_id: input.appId,
    client_secret: input.appSecret,
    redirect_uri: input.redirectUri,
    code: input.code
  });
  const now = new Date();

  const response = await fetch(`${GRAPH_BASE_URL}/oauth/access_token?${params.toString()}`, {
    signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS)
  });
  const body = (await response.json().catch(() => ({}))) as MetaTokenResponse;

  if (!response.ok || !body.access_token) {
    throw new Error(`Token exchange failed: ${response.status} ${JSON.stringify(body)}`);
  }

  return {
    access_token: body.access_token,
    token_type: body.token_type,
    scope: body.scope,
    expiresAt: expiresAtFrom(body, now)
  };
}

/**
 * Swaps a user access token for a long-lived one (about 60 days). Used right after OAuth,
 * whose code exchange gives a token that lasts hours, and by the scheduled refresh job.
 * https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived
 */
export async function exchangeForLongLivedToken(input: {
  appId: string;
  appSecret: string;
  accessToken: string;
  now?: Date;
}): Promise<MetaToken> {
  const params = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: input.appId,
    client_secret: input.appSecret,
    fb_exchange_token: input.accessToken
  });
  const now = input.now ?? new Date();

  const response = await fetch(`${GRAPH_BASE_URL}/oauth/access_token?${params.toString()}`, {
    signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS)
  });
  const body = (await response.json().catch(() => ({}))) as MetaTokenResponse;

  if (!response.ok || !body.access_token) {
    // Meta's error object, without echoing anything token-like back into logs.
    const error = (body as { error?: { message?: string; code?: number } }).error;
    throw new Error(
      `Long-lived token exchange failed: ${response.status} ${error?.message ?? "no details"}`
    );
  }

  return {
    access_token: body.access_token,
    token_type: body.token_type,
    expiresAt: expiresAtFrom(body, now)
  };
}

export async function fetchInstagramProfile(accessToken: string): Promise<{
  pageId: string | null;
  pageName: string | null;
  igBusinessAccountId: string | null;
}> {
  const params = new URLSearchParams({
    fields: "id,name,instagram_business_account{id,username}",
    access_token: accessToken
  });

  const response = await fetch(`${GRAPH_BASE_URL}/me/accounts?${params}`, {
    signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS)
  });
  const body = (await response.json().catch(() => ({}))) as MetaAccountsResponse;

  if (!response.ok) {
    throw new Error(`Failed to fetch page accounts: ${response.status} ${JSON.stringify(body)}`);
  }

  const page = (body.data ?? []).find((item) => item.instagram_business_account?.id && item.id);

  if (!page) {
    return {
      pageId: null,
      pageName: null,
      igBusinessAccountId: null
    };
  }

  return {
    pageId: page.id ?? null,
    pageName: page.name ?? null,
    igBusinessAccountId: page.instagram_business_account?.id ?? null
  };
}

export function getRedirectUri(
  request: { protocol: string; headers: Record<string, unknown> },
  env: Env
): string {
  const configured = env.metaAppRedirectUri.trim();
  if (configured) return configured;

  const host = String(request.headers.host ?? "localhost:3000");
  return `${request.protocol}://${host}/oauth/meta/callback`;
}
