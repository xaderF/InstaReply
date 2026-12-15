import { ContactSegment, MessageDirection, Prisma, PrismaClient } from "@prisma/client";
import { NotFoundError } from "../http/errors";
import type {
  ConversationListQuery,
  ConversationListResponse,
  ConversationSummary
} from "../http/schemas";
import { decodeKeyCursor, encodeKeyCursor } from "../utils/cursor";
import { expireStaleDrafts } from "./drafts";

type SummaryRow = {
  threadId: string;
  senderIgId: string;
  segment: ContactSegment | null;
  username: string | null;
  name: string | null;
  profilePicUrl: string | null;
  lastText: string | null;
  lastDirection: MessageDirection;
  lastAt: Date;
  inboundCount: number;
  lastInboundAt: Date;
  lastAutoReplyAt: Date | null;
  needsReview: number;
};

/**
 * One row per conversation that has at least one customer message, newest activity first.
 * Computed in SQL over every message, so counts are exact however much history there is.
 */
function summaryQuery(filter: Prisma.Sql, limit: number): Prisma.Sql {
  return Prisma.sql`
    WITH inbound AS (
      SELECT "threadId",
             count(*)::int AS "inboundCount",
             max("receivedAt") AS "lastInboundAt",
             (array_agg("senderIgId" ORDER BY "receivedAt" DESC))[1] AS "senderIgId"
      FROM "Message"
      WHERE direction = 'IN'
      GROUP BY "threadId"
    ),
    last_message AS (
      SELECT DISTINCT ON ("threadId")
             "threadId", text AS "lastText", direction AS "lastDirection", "receivedAt" AS "lastAt"
      FROM "Message"
      ORDER BY "threadId", "receivedAt" DESC, id DESC
    ),
    drafts AS (
      SELECT "threadId",
             max("decidedAt") FILTER (WHERE status = 'AUTO_SENT') AS "lastAutoReplyAt",
             count(*) FILTER (WHERE status IN ('PENDING', 'FAILED'))::int AS "needsReview"
      FROM "ReplyDraft"
      GROUP BY "threadId"
    )
    SELECT i."threadId", i."senderIgId", c.segment, c.username, c.name, c."profilePicUrl",
           l."lastText", l."lastDirection", l."lastAt",
           i."inboundCount", i."lastInboundAt",
           d."lastAutoReplyAt", COALESCE(d."needsReview", 0)::int AS "needsReview"
    FROM inbound i
    JOIN last_message l ON l."threadId" = i."threadId"
    LEFT JOIN drafts d ON d."threadId" = i."threadId"
    LEFT JOIN "Contact" c ON c."senderIgId" = i."senderIgId"
    WHERE ${filter}
    ORDER BY l."lastAt" DESC, i."threadId" DESC
    LIMIT ${limit}
  `;
}

function toSummary(row: SummaryRow): ConversationSummary {
  return {
    threadId: row.threadId,
    customer: {
      senderIgId: row.senderIgId,
      segment: row.segment ?? ContactSegment.STRANGER,
      username: row.username,
      name: row.name,
      profilePicUrl: row.profilePicUrl
    },
    lastMessage: {
      text: row.lastText ?? "",
      direction: row.lastDirection,
      at: row.lastAt.toISOString()
    },
    inboundCount: row.inboundCount,
    lastInboundAt: row.lastInboundAt.toISOString(),
    lastAutoReplyAt: row.lastAutoReplyAt?.toISOString() ?? null,
    needsReview: row.needsReview
  };
}

export async function listConversations(
  prisma: PrismaClient,
  query: ConversationListQuery,
  now = new Date()
): Promise<ConversationListResponse> {
  await expireStaleDrafts(prisma, now);

  const filters: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.search) {
    const like = (text: string) => `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const pattern = like(query.search);
    const handle = like(query.search.replace(/^@/, ""));
    filters.push(
      Prisma.sql`(i."senderIgId" ILIKE ${pattern} OR c.username ILIKE ${handle} OR c.name ILIKE ${pattern})`
    );
  }
  if (query.cursor) {
    const after = decodeKeyCursor(query.cursor);
    // Columns are UTC timestamps without a zone; convert explicitly so the comparison doesn't
    // depend on the database session's time zone.
    const at = Prisma.sql`(${after.at.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
    filters.push(
      Prisma.sql`(l."lastAt" < ${at} OR (l."lastAt" = ${at} AND i."threadId" < ${after.id}))`
    );
  }

  const rows = await prisma.$queryRaw<SummaryRow[]>(
    summaryQuery(Prisma.join(filters, " AND "), query.limit + 1)
  );
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toSummary),
    nextCursor:
      rows.length > query.limit && last ? encodeKeyCursor(last.lastAt, last.threadId) : null
  };
}

export async function getConversation(
  prisma: PrismaClient,
  threadId: string,
  now = new Date()
): Promise<ConversationSummary> {
  await expireStaleDrafts(prisma, now);
  const [row] = await prisma.$queryRaw<SummaryRow[]>(
    summaryQuery(Prisma.sql`i."threadId" = ${threadId}`, 1)
  );
  if (!row) throw new NotFoundError("Conversation not found");
  return toSummary(row);
}
