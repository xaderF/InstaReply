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
};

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
}): Promise<{ access_token: string; token_type?: string; scope?: string }> {
  const params = new URLSearchParams({
    client_id: input.appId,
    client_secret: input.appSecret,
    redirect_uri: input.redirectUri,
    code: input.code
  });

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
    scope: body.scope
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

  const page = (body.data ?? []).find(
    (item) => item.instagram_business_account?.id && item.id
  );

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
