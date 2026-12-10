import assert from "node:assert/strict";
import test from "node:test";
import cookie from "@fastify/cookie";
import formbody from "@fastify/formbody";
import { ConnectionStatus, ContactSegment, MessageDirection, PrismaClient } from "@prisma/client";
import Fastify, { FastifyInstance } from "fastify";
import { Env } from "../../apps/server/src/config/env";
import { registerHttp } from "../../apps/server/src/http/setup";
import { registerApiRoutes } from "../../apps/server/src/routes/api";
import { registerConsoleRoutes } from "../../apps/server/src/routes/console";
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
  const contacts = new Map<string, { senderIgId: string; segment: ContactSegment }>();
  const deliveryLogs: Array<{ messageId: string; status: string; error?: string | null }> = [];

  const prisma = {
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
        const record = { senderIgId: where.senderIgId, segment: update.segment };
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

async function buildApp(
  prisma: PrismaClient,
  env: Env,
  ig: IgService = { sendMessage: async () => ({ messageId: "out_1", latencyMs: 1 }) }
): Promise<FastifyInstance> {
  const app = Fastify();
  registerHttp(app);
  await app.register(formbody);
  await app.register(cookie, { secret: env.sessionSecret });
  registerConsoleRoutes(app);
  registerApiRoutes(app, { prisma, ig, env, logger: app.log });
  registerOauthRoutes(app, { prisma, env, logger: app.log });
  return app;
}

test("GET /app renders the console shell; old URLs redirect to it", async () => {
  const db = createPrismaMock();
  const app = await buildApp(db.prisma, createTestEnv());

  try {
    const response = await app.inject({ method: "GET", url: "/app" });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /InstaReply Console/);
    assert.match(response.body, /\/app\/static\/reactConsole\.js/);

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
    assert.ok(Array.isArray(payload.contacts));
    assert.ok(Array.isArray(payload.messages));
    assert.ok(Array.isArray(payload.accountSummaries));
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

test("POST /api/app/send handles not-found, success, and send failure", async () => {
  const db = createPrismaMock();
  let sendShouldFail = false;
  const ig: IgService = {
    sendMessage: async () => {
      if (sendShouldFail) throw new Error("network fail");
      return { messageId: "meta_out_1", latencyMs: 12 };
    }
  };
  const app = await buildApp(db.prisma, createTestEnv(), ig);

  try {
    const notFound = await app.inject({
      method: "POST",
      url: "/api/app/send",
      payload: { messageId: "missing_id", reply: "test" }
    });
    assert.equal(notFound.statusCode, 404);
    assert.deepEqual(notFound.json(), {
      error: { code: "not_found", message: "Inbound message not found" }
    });

    const success = await app.inject({
      method: "POST",
      url: "/api/app/send",
      payload: { messageId: "msg_1", reply: "Manual reply text" }
    });
    assert.equal(success.statusCode, 200);
    assert.ok(
      [...db.messages.values()].some(
        (m) => m.direction === MessageDirection.OUT && m.text === "Manual reply text"
      )
    );
    assert.ok(db.deliveryLogs.some((log) => log.status === "SENT_MANUAL"));

    sendShouldFail = true;
    const failed = await app.inject({
      method: "POST",
      url: "/api/app/send",
      payload: { messageId: "msg_1", reply: "This will fail" }
    });
    assert.equal(failed.statusCode, 502);
    assert.equal(failed.json().error.code, "upstream_failed");
    assert.ok(db.deliveryLogs.some((log) => log.status === "ERROR_MANUAL"));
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
    assert.match(String(response.headers.location), /^\/app\?notice=OAuth%20not%20configured/);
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

test("the console script is served regardless of the working directory", async () => {
  const db = createPrismaMock();
  const originalCwd = process.cwd();
  const app = await buildApp(db.prisma, createTestEnv());

  try {
    process.chdir("/");
    const response = await app.inject({ method: "GET", url: "/app/static/reactConsole.js" });
    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers["content-type"]), /javascript/);
    assert.match(response.body, /createRoot/);
  } finally {
    process.chdir(originalCwd);
    await app.close();
  }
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
    const body = url.includes("/oauth/access_token")
      ? { access_token: "long_lived_token", token_type: "bearer", scope: "pages_show_list" }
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
    assert.ok(requested[1].startsWith("https://graph.facebook.com/v26.0/me/accounts?"));

    assert.equal(db.connection.status, ConnectionStatus.CONNECTED);
    assert.equal(db.connection.igBusinessAccountId, "ig_biz_999");
    assert.equal(db.connection.pageName, "Demo Shop");
    assert.equal(
      decryptSecret(String(db.connection.accessToken), env.tokenEncryptionKey),
      "long_lived_token"
    );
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
