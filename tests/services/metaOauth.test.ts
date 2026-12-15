import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { exchangeForLongLivedToken } from "../../apps/server/src/services/metaOauth";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("exchanges for a long-lived token and works out when it expires", async () => {
  let requested = "";
  globalThis.fetch = (async (url: string | URL) => {
    requested = String(url);
    return new Response(
      JSON.stringify({ access_token: "long", token_type: "bearer", expires_in: 5_184_000 }),
      { status: 200 }
    );
  }) as typeof fetch;
  const now = new Date("2026-12-01T00:00:00Z");

  const token = await exchangeForLongLivedToken({
    appId: "app",
    appSecret: "secret",
    accessToken: "short",
    now
  });

  const params = new URL(requested).searchParams;
  assert.equal(params.get("grant_type"), "fb_exchange_token");
  assert.equal(params.get("fb_exchange_token"), "short");
  assert.equal(token.access_token, "long");
  assert.equal(token.expiresAt?.toISOString(), "2027-01-30T00:00:00.000Z");
});

test("a Meta error becomes a readable message without the token in it", async () => {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ error: { message: "Error validating access token", code: 190 } }),
      { status: 400 }
    )) as typeof fetch;

  await assert.rejects(
    exchangeForLongLivedToken({ appId: "a", appSecret: "s", accessToken: "secret_token" }),
    (error: Error) =>
      /400 Error validating access token/.test(error.message) &&
      !error.message.includes("secret_token")
  );
});

test("no expires_in means the expiry is unknown", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ access_token: "x" }), { status: 200 })) as typeof fetch;
  const token = await exchangeForLongLivedToken({ appId: "a", appSecret: "s", accessToken: "t" });
  assert.equal(token.expiresAt, null);
});
