import { PrismaClient } from "@prisma/client";
import { Env } from "../config/env";
import type { ConsoleStateView } from "../http/schemas";
import { getOrCreateInstagramConnection, toConnectionView } from "./connection";
import { ensureAllPolicies } from "./policy";

/** Everything the console needs on load, except the OAuth and demo settings the route adds. */
export type ConsoleState = Omit<ConsoleStateView, "oauth" | "demo">;

type StatsRow = {
  customers: number;
  messages: number;
  knowledgeEntries: number;
  FRIEND: number;
  KNOWN: number;
  STRANGER: number;
  VIP: number;
};

/**
 * Counts over every row, in one round trip. (This used to count a sample of the latest 50
 * contacts and 500 messages in JavaScript, so the numbers drifted as the account grew.)
 */
export async function loadConsoleStats(prisma: PrismaClient): Promise<ConsoleState["stats"]> {
  const [row] = await prisma.$queryRaw<StatsRow[]>`
    SELECT
      (SELECT count(DISTINCT "senderIgId") FROM "Message" WHERE direction = 'IN')::int AS customers,
      (SELECT count(*) FROM "Message")::int AS messages,
      (SELECT count(*) FROM "KnowledgeEntry")::int AS "knowledgeEntries",
      (SELECT count(*) FROM "Contact" WHERE segment = 'FRIEND')::int AS "FRIEND",
      (SELECT count(*) FROM "Contact" WHERE segment = 'KNOWN')::int AS "KNOWN",
      (SELECT count(*) FROM "Contact" WHERE segment = 'STRANGER')::int AS "STRANGER",
      (SELECT count(*) FROM "Contact" WHERE segment = 'VIP')::int AS "VIP"
  `;
  return {
    customers: row?.customers ?? 0,
    messages: row?.messages ?? 0,
    knowledgeEntries: row?.knowledgeEntries ?? 0,
    segmentCounts: {
      FRIEND: row?.FRIEND ?? 0,
      KNOWN: row?.KNOWN ?? 0,
      STRANGER: row?.STRANGER ?? 0,
      VIP: row?.VIP ?? 0
    }
  };
}

export async function loadConsoleState(prisma: PrismaClient): Promise<ConsoleState> {
  const connection = await getOrCreateInstagramConnection(prisma);
  const policies = await ensureAllPolicies(prisma);
  const stats = await loadConsoleStats(prisma);

  return {
    connection: toConnectionView(connection),
    policies: policies.map((policy) => ({
      segment: policy.segment,
      autoSend: policy.autoSend,
      requireHumanApproval: policy.requireHumanApproval,
      template: policy.template
    })),
    stats
  };
}

export async function resolveOutboundSenderId(prisma: PrismaClient, env: Env): Promise<string> {
  const connection = await prisma.instagramConnection.findFirst({
    where: { status: "CONNECTED" },
    orderBy: { updatedAt: "desc" }
  });

  return (
    connection?.igBusinessAccountId?.trim() ||
    env.metaIgBusinessAccountId.trim() ||
    "ig_business_account"
  );
}
