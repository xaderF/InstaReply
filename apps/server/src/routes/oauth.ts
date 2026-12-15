import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { FastifyBaseLogger, FastifyInstance, FastifyReply } from "fastify";
import { Env } from "../config/env";
import {
  markInstagramConnectionError,
  upsertConnectedInstagramConnection
} from "../services/connection";
import {
  buildAuthorizeUrl,
  exchangeCodeForToken,
  exchangeForLongLivedToken,
  fetchInstagramProfile,
  getRedirectUri,
  isOauthConfigured
} from "../services/metaOauth";
import { safeEqual } from "../utils/crypto";
import { toErrorMessage } from "../utils/errors";

type OauthRouteDeps = {
  prisma: PrismaClient;
  env: Env;
  logger: FastifyBaseLogger;
};

/**
 * The `state` value is a random nonce stored in a short-lived signed cookie when the flow
 * starts and checked on the callback. It stops another site from completing an OAuth flow
 * in your browser and attaching *their* Instagram account to your InstaReply (login CSRF).
 */
const STATE_COOKIE = "ir_oauth_state";
const STATE_COOKIE_PATH = "/oauth/meta";

function redirectWithNotice(reply: FastifyReply, notice: string) {
  return reply.redirect(`/app/connection?notice=${encodeURIComponent(notice)}`);
}

export function registerOauthRoutes(app: FastifyInstance, deps: OauthRouteDeps): void {
  app.get("/oauth/meta/start", async (request, reply) => {
    if (deps.env.demoMode) {
      return redirectWithNotice(reply, "Connecting an account is turned off in the demo.");
    }
    if (!isOauthConfigured(deps.env)) {
      await markInstagramConnectionError(
        deps.prisma,
        "OAuth cannot start: META_APP_ID or META_APP_SECRET is not configured."
      );
      return redirectWithNotice(
        reply,
        "OAuth not configured. Add META_APP_ID and META_APP_SECRET."
      );
    }

    const state = crypto.randomBytes(16).toString("hex");
    reply.setCookie(STATE_COOKIE, state, {
      signed: true,
      httpOnly: true,
      sameSite: "lax",
      secure: deps.env.isProduction,
      path: STATE_COOKIE_PATH,
      maxAge: 10 * 60
    });

    return reply.redirect(buildAuthorizeUrl(deps.env, getRedirectUri(request, deps.env), state));
  });

  app.get<{
    Querystring: {
      code?: string;
      state?: string;
      error?: string;
      error_description?: string;
    };
  }>("/oauth/meta/callback", async (request, reply) => {
    const storedStateCookie = request.cookies[STATE_COOKIE];
    const storedState = storedStateCookie ? request.unsignCookie(storedStateCookie) : null;
    reply.clearCookie(STATE_COOKIE, { path: STATE_COOKIE_PATH });

    if (
      !storedState?.valid ||
      !storedState.value ||
      !safeEqual(request.query.state ?? "", storedState.value)
    ) {
      await markInstagramConnectionError(deps.prisma, "OAuth callback had an invalid state value.");
      return redirectWithNotice(
        reply,
        "OAuth session expired or was invalid. Please try connecting again."
      );
    }

    if (request.query.error) {
      const message =
        request.query.error_description?.trim() ||
        request.query.error.trim() ||
        "OAuth permission request was declined.";
      await markInstagramConnectionError(deps.prisma, message);
      return redirectWithNotice(reply, "OAuth failed. Check connection details.");
    }

    const code = request.query.code?.trim();
    if (!code) {
      await markInstagramConnectionError(deps.prisma, "OAuth callback missing code.");
      return redirectWithNotice(reply, "OAuth callback did not include a code.");
    }

    if (!isOauthConfigured(deps.env)) {
      await markInstagramConnectionError(
        deps.prisma,
        "OAuth callback failed: app credentials are not configured."
      );
      return redirectWithNotice(reply, "OAuth credentials are not configured in environment.");
    }

    try {
      const appId = deps.env.metaAppId.trim();
      const appSecret = deps.env.metaAppSecret.trim();
      const shortLived = await exchangeCodeForToken({
        code,
        appId,
        appSecret,
        redirectUri: getRedirectUri(request, deps.env)
      });
      // The code gives a token that lasts hours; swap it for one that lasts about 60 days
      // (the refresh job renews it before then). If the swap fails, keep the short one.
      const token = await exchangeForLongLivedToken({
        appId,
        appSecret,
        accessToken: shortLived.access_token
      })
        .then((longLived) => ({ ...shortLived, ...longLived, scope: shortLived.scope }))
        .catch((error: unknown) => {
          deps.logger.warn({ error: toErrorMessage(error) }, "Couldn't get a long-lived token");
          return shortLived;
        });

      const profile = await fetchInstagramProfile(token.access_token);
      if (!profile.igBusinessAccountId) {
        throw new Error(
          "OAuth succeeded but no instagram_business_account was found on linked pages."
        );
      }

      await upsertConnectedInstagramConnection(deps.prisma, deps.env.tokenEncryptionKey, {
        accessToken: token.access_token,
        igBusinessAccountId: profile.igBusinessAccountId,
        pageId: profile.pageId,
        pageName: profile.pageName,
        scope: token.scope ?? null,
        tokenType: token.token_type ?? null,
        tokenExpiresAt: token.expiresAt
      });

      return redirectWithNotice(reply, "Instagram connected successfully.");
    } catch (error) {
      deps.logger.error({ error }, "Meta OAuth callback failed");
      await markInstagramConnectionError(deps.prisma, toErrorMessage(error));
      return redirectWithNotice(reply, "OAuth token exchange failed. Check logs and app settings.");
    }
  });
}
