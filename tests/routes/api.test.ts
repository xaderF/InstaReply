import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import cookie from "@fastify/cookie";
import formbody from "@fastify/formbody";
import { ConnectionStatus, ContactSegment, MessageDirection, PrismaClient } from "@prisma/client";
import Fastify, { FastifyInstance } from "fastify";
import { Env } from "../../apps/server/src/config/env";
import { registerHttp } from "../../apps/server/src/http/setup";
import { registerApiRoutes } from "../../apps/server/src/routes/api";
import {
  CONSOLE_CSP,
  findWebDist,
  registerConsoleRoutes
} from "../../apps/server/src/routes/console";
import { registerSecurityHeaders } from "../../apps/server/src/plugins/securityHeaders";
import { registerOauthRoutes } from "../../apps/server/src/routes/oauth";
import { IgService } from "../../apps/server/src/services/ig";
import { decryptSecret, isEncryptedSecret } from "../../apps/server/src/utils/crypto";
import { createTestEnv } from "../helpers/env";

type ConnectionRecord = {
  id: string;
  status: ConnectionStatus;
  pageId: string | null;
  pageName: string | null;
  igBusinessAccountId: string | null;
  accessToken: string | null;
  tokenType: string | null;
  scope: string | null;
  lastError: string | null;
  tokenExpiresAt: Date | null;
  connectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type MessageRecord = {
  id: string;
  igMessageId: string;
  threadId: string;
  senderIgId: string;
  direction: MessageDirection;
  text: string | null;
  receivedAt: Date;
  intent: string | null;
  confidence: number | null;
  needsHumanApproval: boolean;
  suggestedReply: string | null;
};

function createPrismaMock() {
  let idCounter = 0;
  const nextId = (prefix: string) => `${prefix}_${++idCounter}`;
  const connection: ConnectionRecord = {
    id: "connection_1",
    status: ConnectionStatus.DISCONNECTED,
    pageId: null,
    pageName: null,
    igBusinessAccountId: null,
    accessToken: null,
    tokenType: null,
    scope: null,
    lastError: null,
    tokenExpiresAt: null,
    connectedAt: null,
    createdAt: new Date(),
    updatedAt: new Date()
  };
  const messages = new Map<string, MessageRecord>();
  messages.set("msg_1", {
    id: "msg_1",
    senderIgId: "user_1",
    threadId: "thread_1",
    igMessageId: "mid_1",
    text: "Hello",
    intent: "general_question",
    confidence: 0.85,
    suggestedReply: "Hi there!",
    direction: MessageDirection.IN,
    needsHumanApproval: false,
    receivedAt: new Date()
  });
  const contacts = new Map<
    string,
    {
      senderIgId: string;
      segment: ContactSegment;
      username: string | null;
      name: string | null;
      profilePicUrl: string | null;
    }
  >();
  const deliveryLogs: Array<{ messageId: string; status: string; error?: string | null }> = [];

  const prisma = {
    // loadConsoleStats: one row of counts.
    $queryRaw: async () => [
      {
        customers: 1,
        messages: messages.size,
        knowledgeEntries: 0,
        FRIEND: 0,
        KNOWN: 0,
        STRANGER: contacts.size,
        VIP: 0
      }
    ],
    instagramConnection: {
      findFirst: async (): Promise<ConnectionRecord | null> => connection,
      create: async (): Promise<ConnectionRecord> => connection,
      update: async ({ data }: { data: Partial<ConnectionRecord> }) => {
        Object.assign(connection, data, { updatedAt: new Date() });
        return connection;
      }
    },
    replyPolicy: {
      upsert: async ({
        where,
        create
      }: {
        where: { segment: ContactSegment };
        create: { autoSend: boolean; requireHumanApproval: boolean; template: string | null };
      }) => ({
        id: nextId("policy"),
        segment: where.segment,
        ...create,
        createdAt: new Date(),
        updatedAt: new Date()
      })
    },
    contact: {
      findMany: async () => [...contacts.values()],
      upsert: async ({
        where,
        update
      }: {
        where: { senderIgId: string };
        update: { segment: ContactSegment };
      }) => {
        const record = {
          senderIgId: where.senderIgId,
          segment: update.segment,
          username: null,
          name: null,
          profilePicUrl: null
        };
        contacts.set(where.senderIgId, record);
        return record;
      }
    },
    message: {
      findMany: async () => [...messages.values()],
      findUnique: async ({ where }: { where: { id: string } }) => messages.get(where.id) ?? null,
      create: async ({
        data
      }: {
        data: Omit<
          MessageRecord,
          "id" | "intent" | "confidence" | "needsHumanApproval" | "suggestedReply"
        >;
      }) => {
        const created: MessageRecord = {
          id: nextId("message"),
          intent: null,
          confidence: null,
          needsHumanApproval: false,
          suggestedReply: null,
          ...data
        };
        messages.set(created.id, created);
        return created;
      }
    },
    deliveryLog: {
      create: async ({ data }: { data: { messageId: string; status: string; error?: string } }) => {
        deliveryLogs.push(data);
        return data;
      }
    }
  };

  return {
    prisma: prisma as unknown as PrismaClient,
    connection,
    messages,
    contacts,
    deliveryLogs
  };
}

/** A stand-in for apps/web/dist, so these tests don't need the web app built. */
function createFakeWebDist(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "instareply-web-"));
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(
    path.join(dir, "index.html"),
    '<!doctype html><title>InstaReply</title><script type="module" src="/app/assets/index-abc.js"></script><div id="root"></div>'
  );
  writeFileSync(path.join(dir, "assets", "index-abc.js"), "console.log('console app');");
  return dir;
}

const fakeWebDist = createFakeWebDist();

async function buildApp(
  prisma: PrismaClient,
  env: Env,
  ig: IgService = { sendMessage: async () => ({ messageId: "out_1", latencyMs: 1 }) },
  webDist: string | null = fakeWebDist
): Promise<FastifyInstance> {
  const app = Fastify();
  registerHttp(app);
  registerSecurityHeaders(app, { hsts: false });
  await app.register(formbody);
  await app.register(cookie, { secret: env.sessionSecret });
  await registerConsoleRoutes(app, { webDist });
  registerApiRoutes(app, { prisma, ig, env, logger: app.log });
  registerOauthRoutes(app, { prisma, env, logger: app.log });
  return app;
}

test("GET /app and every page under it serve the console with a strict CSP; old URLs redirect", async () => {
  const db = createPrismaMock();
  const app = await buildApp(db.prisma, createTestEnv());

  try {
    for (const url of ["/app", "/app/", "/app/inbox", "/app/contacts?x=1", "/app/no/such/page"]) {
      const response = await app.inject({ method: "GET", url });
      assert.equal(response.statusCode, 200, url);
      assert.match(response.body, /<div id="root">/, url);
      assert.equal(response.headers["content-security-policy"], CONSOLE_CSP, url);
      assert.equal(response.headers["cache-control"], "no-cache", url);
    }

    // Other routes keep the default policy.
    const api = await app.inject({ method: "GET", url: "/api/app/state" });
    assert.equal(api.headers["content-security-policy"], "frame-ancestors 'none'");

    for (const legacy of ["/app-react", "/admin"]) {
      const redirect = await app.inject({ method: "GET", url: legacy });
      assert.equal(redirect.statusCode, 302);
      assert.equal(redirect.headers.location, "/app");
    }
  } finally {
    await app.close();
  }
});

test("GET /api/app/state returns console data without the access token", async () => {
  const db = createPrismaMock();
  db.connection.accessToken = "enc:v1:secret";
  const app = await buildApp(db.prisma, createTestEnv());

  try {
    const response = await app.inject({ method: "GET", url: "/api/app/state" });
    assert.equal(response.statusCode, 200);
    const payload = response.json();
    assert.ok(payload.connection);
    assert.equal(payload.connection.accessToken, undefined);
    assert.equal(payload.connection.hasAccessToken, true);
    assert.ok(Array.isArray(payload.policies));
    assert.equal(payload.stats.customers, 1);
    assert.equal(payload.stats.messages, 1);
    assert.deepEqual(payload.stats.segmentCounts, { FRIEND: 0, KNOWN: 0, STRANGER: 0, VIP: 0 });
    // The old sampled lists are gone: pages use /api/contacts and /api/conversations.
    assert.equal(payload.contacts, undefined);
    assert.equal(payload.accountSummaries, undefined);
    assert.ok(payload.oauth);
  } finally {
    await app.close();
  }
});

test("POST /api/app/connection/manual encrypts the token and doesn't echo it back", async () => {
  const db = createPrismaMock();
  const env = createTestEnv();
  const app = await buildApp(db.prisma, env);

  try {
    const response = await app.inject({
      method: "POST",
      url: "/api/app/connection/manual",
      payload: {
        accessToken: "manual_token",
        igBusinessAccountId: "178412341234",
        pageName: "Test Page"
      }
    });

    assert.equal(response.statusCode, 200);
    assert.ok(!response.body.includes("manual_token"));
    assert.equal(db.connection.status, ConnectionStatus.CONNECTED);
    assert.equal(db.connection.igBusinessAccountId, "178412341234");
    assert.ok(isEncryptedSecret(String(db.connection.accessToken)));
    assert.equal(
      decryptSecret(String(db.connection.accessToken), env.tokenEncryptionKey),
      "manual_token"
    );

    const missing = await app.inject({
      method: "POST",
      url: "/api/app/connection/manual",
      payload: { accessToken: "x" }
    });
    assert.equal(missing.statusCode, 400);
  } finally {
    await app.close();
  }
});

test("POST /api/app/contact-segment validates the segment", async () => {
  const db = createPrismaMock();
  const app = await buildApp(db.prisma, createTestEnv());

  try {
    const invalid = await app.inject({
      method: "POST",
      url: "/api/app/contact-segment",
      payload: { senderIgId: "user_1", segment: "NOT_VALID" }
    });
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalid.json().error.code, "validation_failed");
    assert.equal(invalid.json().error.details[0].path, "/segment");

    const valid = await app.inject({
      method: "POST",
      url: "/api/app/contact-segment",
      payload: { senderIgId: "user_1", segment: "VIP" }
    });
    assert.equal(valid.statusCode, 200);
    assert.equal(db.contacts.get("user_1")?.segment, ContactSegment.VIP);
  } finally {
    await app.close();
  }
});

test("GET /oauth/meta/start handles missing oauth config", async () => {
  const db = createPrismaMock();
  const app = await buildApp(db.prisma, createTestEnv());

  try {
    const response = await app.inject({ method: "GET", url: "/oauth/meta/start" });
    assert.equal(response.statusCode, 302);
    assert.match(
      String(response.headers.location),
      /^\/app\/connection\?notice=OAuth%20not%20configured/
    );
    assert.equal(db.connection.status, ConnectionStatus.ERROR);
    assert.match(String(db.connection.lastError), /META_APP_ID/);
  } finally {
    await app.close();
  }
});

test("GET /oauth/meta/start redirects to Meta with a state bound to a cookie", async () => {
  const db = createPrismaMock();
  const env = createTestEnv({
    metaAppId: "123456",
    metaAppSecret: "top_secret",
    metaAppRedirectUri: "https://demo.example.com/oauth/meta/callback"
  });
  const app = await buildApp(db.prisma, env);

  try {
    const response = await app.inject({ method: "GET", url: "/oauth/meta/start" });
    assert.equal(response.statusCode, 302);

    const location = new URL(String(response.headers.location));
    assert.equal(
      location.origin + location.pathname,
      "https://www.facebook.com/v26.0/dialog/oauth"
    );
    assert.equal(location.searchParams.get("client_id"), "123456");

    const state = location.searchParams.get("state");
    assert.match(String(state), /^[0-9a-f]{32}$/);

    const stateCookie = response.cookies.find((c) => c.name === "ir_oauth_state");
    assert.ok(stateCookie?.httpOnly);
    assert.equal(app.unsignCookie(stateCookie.value).value, state);
  } finally {
    await app.close();
  }
});

test("GET /oauth/meta/callback rejects a missing or mismatched state", async () => {
  const db = createPrismaMock();
  const env = createTestEnv({ metaAppId: "123456", metaAppSecret: "top_secret" });
  const app = await buildApp(db.prisma, env);

  try {
    const noCookie = await app.inject({
      method: "GET",
      url: "/oauth/meta/callback?code=abc&state=anything"
    });
    assert.equal(noCookie.statusCode, 302);
    assert.match(String(noCookie.headers.location), /OAuth%20session%20expired/);
    assert.equal(db.connection.status, ConnectionStatus.ERROR);

    const mismatched = await app.inject({
      method: "GET",
      url: "/oauth/meta/callback?code=abc&state=attacker_state",
      cookies: { ir_oauth_state: app.signCookie("real_state") }
    });
    assert.match(String(mismatched.headers.location), /OAuth%20session%20expired/);
    assert.match(String(db.connection.lastError), /invalid state/);
  } finally {
    await app.close();
  }
});

test("console assets are served with long-lived caching; missing ones 404", async () => {
  const db = createPrismaMock();
  const app = await buildApp(db.prisma, createTestEnv());

  try {
    const response = await app.inject({ method: "GET", url: "/app/assets/index-abc.js" });
    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers["content-type"]), /javascript/);
    assert.match(String(response.headers["cache-control"]), /immutable/);

    const missing = await app.inject({ method: "GET", url: "/app/assets/nope.js" });
    assert.equal(missing.statusCode, 404);
  } finally {
    await app.close();
  }
});

test("without a built console, /app explains how to build it", async () => {
  const db = createPrismaMock();
  const app = await buildApp(db.prisma, createTestEnv(), undefined, null);

  try {
    const response = await app.inject({ method: "GET", url: "/app/inbox" });
    assert.equal(response.statusCode, 503);
    assert.match(response.body, /npm run build/);
  } finally {
    await app.close();
  }
});

test("findWebDist picks the first folder that has an index.html", () => {
  assert.equal(findWebDist(["/definitely/not/here", fakeWebDist]), fakeWebDist);
  assert.equal(findWebDist(["/definitely/not/here"]), null);
});

test("GET /oauth/meta/callback exchanges the code and stores the account with an encrypted token", async () => {
  const db = createPrismaMock();
  const env = createTestEnv({
    metaAppId: "123456",
    metaAppSecret: "top_secret",
    metaAppRedirectUri: "https://demo.example.com/oauth/meta/callback"
  });
  const app = await buildApp(db.prisma, env);
  const originalFetch = globalThis.fetch;
  const requested: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    const body = url.includes("grant_type=fb_exchange_token")
      ? { access_token: "long_lived_token", token_type: "bearer", expires_in: 5_184_000 }
      : url.includes("/oauth/access_token")
        ? { access_token: "short_lived_token", token_type: "bearer", scope: "pages_show_list" }
        : {
            data: [
              { id: "page_without_ig", name: "Other Page" },
              {
                id: "page_1",
                name: "Demo Shop",
                instagram_business_account: { id: "ig_biz_999", username: "demoshop" }
              }
            ]
          };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  }) as typeof fetch;

  try {
    const response = await app.inject({
      method: "GET",
      url: "/oauth/meta/callback?code=auth_code&state=good_state",
      cookies: { ir_oauth_state: app.signCookie("good_state") }
    });

    assert.equal(response.statusCode, 302);
    assert.match(String(response.headers.location), /Instagram%20connected%20successfully/);
    assert.ok(requested[0].startsWith("https://graph.facebook.com/v26.0/oauth/access_token?"));
    assert.match(requested[0], /code=auth_code/);
    // The hours-long token from the code is swapped for a ~60-day one before it's stored.
    assert.match(
      requested[1],
      /grant_type=fb_exchange_token&.*fb_exchange_token=short_lived_token/
    );
    assert.ok(requested[2].startsWith("https://graph.facebook.com/v26.0/me/accounts?"));

    assert.equal(db.connection.status, ConnectionStatus.CONNECTED);
    assert.equal(db.connection.igBusinessAccountId, "ig_biz_999");
    assert.equal(db.connection.pageName, "Demo Shop");
    assert.equal(
      decryptSecret(String(db.connection.accessToken), env.tokenEncryptionKey),
      "long_lived_token"
    );
    assert.equal(db.connection.scope, "pages_show_list");
    const daysLeft = (Number(db.connection.tokenExpiresAt) - Date.now()) / 86_400_000;
    assert.ok(daysLeft > 59.9 && daysLeft <= 60, `expires in ${daysLeft} days`);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
  }
});

test("GET /oauth/meta/callback records an error when no Instagram account is linked", async () => {
  const db = createPrismaMock();
  const env = createTestEnv({ metaAppId: "123456", metaAppSecret: "top_secret" });
  const app = await buildApp(db.prisma, env);
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const body = String(input).includes("/oauth/access_token")
      ? { access_token: "token" }
      : { data: [{ id: "page_without_ig", name: "Other Page" }] };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;

  try {
    const response = await app.inject({
      method: "GET",
      url: "/oauth/meta/callback?code=auth_code&state=s",
      cookies: { ir_oauth_state: app.signCookie("s") }
    });

    assert.match(String(response.headers.location), /OAuth%20token%20exchange%20failed/);
    assert.equal(db.connection.status, ConnectionStatus.ERROR);
    assert.match(String(db.connection.lastError), /no instagram_business_account/);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
  }
});

// ---- demo mode ----

test("GET /api/app/state says whether this is a demo and whether simulating is allowed", async () => {
  const cases = [
    { env: createTestEnv(), demo: { enabled: false, simulator: true, resetHours: 0 } },
    {
      env: createTestEnv({ isProduction: true }),
      demo: { enabled: false, simulator: false, resetHours: 0 }
    },
    {
      env: createTestEnv({ isProduction: true, demoMode: true, demoResetHours: 6 }),
      demo: { enabled: true, simulator: true, resetHours: 6 }
    }
  ];
  for (const { env, demo } of cases) {
    const app = await buildApp(createPrismaMock().prisma, env);
    try {
      const payload = (await app.inject({ method: "GET", url: "/api/app/state" })).json();
      assert.deepEqual(payload.demo, demo);
    } finally {
      await app.close();
    }
  }
});

test("demo mode locks the Instagram connection (manual, disconnect, OAuth)", async () => {
  const db = createPrismaMock();
  const env = createTestEnv({ demoMode: true, metaAppId: "app", metaAppSecret: "secret" });
  const app = await buildApp(db.prisma, env);

  try {
    const manual = await app.inject({
      method: "POST",
      url: "/api/app/connection/manual",
      payload: { accessToken: "token", igBusinessAccountId: "ig" }
    });
    assert.equal(manual.statusCode, 403);
    assert.equal(manual.json().error.code, "forbidden");
    assert.equal(db.connection.accessToken, null, "nothing stored");

    const disconnect = await app.inject({
      method: "POST",
      url: "/api/app/connection/disconnect"
    });
    assert.equal(disconnect.statusCode, 403);

    const oauth = await app.inject({ method: "GET", url: "/oauth/meta/start" });
    assert.equal(oauth.statusCode, 302);
    assert.match(String(oauth.headers.location), /^\/app\/connection\?notice=.*demo/);

    const state = (await app.inject({ method: "GET", url: "/api/app/state" })).json();
    assert.equal(state.oauth.ready, false);
  } finally {
    await app.close();
  }
});
