import { createHmac, randomUUID } from "node:crypto";
import { MessageDirection, PrismaClient } from "@prisma/client";
import { FastifyInstance } from "fastify";
import { NotFoundError, RateLimitedError, UpstreamError } from "../http/errors";
import { MetaWebhookPayload } from "../types/meta";
import { DEMO_PREFIX } from "./demoData";

/** The business account simulated messages are addressed to. */
export const SIMULATED_BUSINESS_ID = `${DEMO_PREFIX}business`;

export type SimulateInput = {
  text: string;
  /** An existing contact to message as, or… */
  senderIgId?: string;
  /** …a username for a new made-up customer. */
  username?: string;
};

/**
 * Pretends a customer sent a DM: builds the payload Meta would send, signs it with APP_SECRET
 * and posts it to our own webhook. So a simulated message takes exactly the real path:
 * signature check → queue → worker → rules/AI → policy → inbox (and live updates).
 */
export async function simulateIncomingDm(
  deps: {
    prisma: PrismaClient;
    app: FastifyInstance;
    appSecret: string;
    /** The "Simulate" request's ID, so the message's logs share it. */
    requestId?: string;
  },
  input: SimulateInput,
  now = new Date()
): Promise<{ messageId: string; senderIgId: string }> {
  const sender = await resolveSender(deps.prisma, input, now);
  const messageId = `${DEMO_PREFIX}sim_${randomUUID()}`;
  const payload: MetaWebhookPayload = {
    object: "instagram",
    entry: [
      {
        id: SIMULATED_BUSINESS_ID,
        time: now.getTime(),
        messaging: [
          {
            sender: { id: sender.senderIgId },
            recipient: { id: SIMULATED_BUSINESS_ID },
            timestamp: now.getTime(),
            conversation: { id: sender.igThreadId },
            message: { mid: messageId, text: input.text }
          }
        ]
      }
    ]
  };

  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", deps.appSecret).update(body).digest("hex");
  const response = await deps.app.inject({
    method: "POST",
    url: "/webhook/instagram",
    headers: {
      "content-type": "application/json",
      "x-hub-signature-256": `sha256=${signature}`,
      ...(deps.requestId ? { "x-request-id": deps.requestId } : {})
    },
    payload: body
  });
  if (response.statusCode !== 200) {
    throw new UpstreamError(`The webhook rejected the simulated message (${response.statusCode})`);
  }

  return { messageId, senderIgId: sender.senderIgId };
}

/** Continue an existing contact's conversation, or create a made-up customer. */
async function resolveSender(
  prisma: PrismaClient,
  input: SimulateInput,
  now: Date
): Promise<{ senderIgId: string; igThreadId: string }> {
  if (input.senderIgId) {
    const contact = await prisma.contact.findUnique({ where: { senderIgId: input.senderIgId } });
    if (!contact) throw new NotFoundError("Contact not found");
    const last = await prisma.message.findFirst({
      where: { senderIgId: contact.senderIgId, direction: MessageDirection.IN },
      orderBy: { receivedAt: "desc" },
      include: { thread: true }
    });
    return {
      senderIgId: contact.senderIgId,
      igThreadId: last?.thread.igThreadId ?? `${DEMO_PREFIX}thread_sim_${contact.senderIgId}`
    };
  }

  const username = (input.username ?? "").toLowerCase();
  const senderIgId = `${DEMO_PREFIX}sim_${username}`;
  // Made-up profile: no lookup with Meta (profileFetchedAt marks it as done).
  await prisma.contact.upsert({
    where: { senderIgId },
    update: {},
    create: { senderIgId, username, profileFetchedAt: now }
  });
  return { senderIgId, igThreadId: `${DEMO_PREFIX}thread_sim_${username}` };
}

/** A small fixed-window limit per key (IP), so a public demo can't be used to run up AI costs. */
export class SimpleRateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now
  ) {}

  check(key: string): void {
    const at = this.now();
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= at) {
      this.prune(at);
      entry = { count: 0, resetAt: at + this.windowMs };
      this.hits.set(key, entry);
    }
    if (entry.count >= this.limit) throw new RateLimitedError();
    entry.count += 1;
  }

  private prune(at: number): void {
    if (this.hits.size < 1000) return;
    for (const [key, entry] of this.hits) if (entry.resetAt <= at) this.hits.delete(key);
  }
}
