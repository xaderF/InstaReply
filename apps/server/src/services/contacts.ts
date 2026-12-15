import { MessageDirection, Prisma, PrismaClient } from "@prisma/client";
import type { ContactListQuery, ContactListResponse } from "../http/schemas";
import { decodeKeyCursor, encodeKeyCursor } from "../utils/cursor";

/** The Contacts page: every contact, searchable and filterable, most recently updated first. */
export async function listContacts(
  prisma: PrismaClient,
  query: ContactListQuery
): Promise<ContactListResponse> {
  const where: Prisma.ContactWhereInput = {
    ...(query.segment ? { segment: query.segment } : {}),
    ...(query.search
      ? {
          OR: [
            { senderIgId: { contains: query.search, mode: "insensitive" } },
            { username: { contains: query.search.replace(/^@/, ""), mode: "insensitive" } },
            { name: { contains: query.search, mode: "insensitive" } }
          ]
        }
      : {})
  };
  const after = query.cursor ? decodeKeyCursor(query.cursor) : null;

  const [rows, total] = await Promise.all([
    prisma.contact.findMany({
      where: after
        ? {
            AND: [
              where,
              {
                OR: [{ updatedAt: { lt: after.at } }, { updatedAt: after.at, id: { lt: after.id } }]
              }
            ]
          }
        : where,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: query.limit + 1
    }),
    prisma.contact.count({ where })
  ]);

  const page = rows.slice(0, query.limit);
  const hasMore = rows.length > query.limit;

  // Each contact's latest conversation, so the page can link to it.
  const latest = await prisma.message.findMany({
    where: {
      senderIgId: { in: page.map((contact) => contact.senderIgId) },
      direction: MessageDirection.IN
    },
    orderBy: [{ senderIgId: "asc" }, { receivedAt: "desc" }],
    distinct: ["senderIgId"],
    select: { senderIgId: true, threadId: true, receivedAt: true }
  });
  const latestBySender = new Map(latest.map((message) => [message.senderIgId, message]));

  return {
    items: page.map((contact) => {
      const last = latestBySender.get(contact.senderIgId);
      return {
        senderIgId: contact.senderIgId,
        segment: contact.segment,
        username: contact.username,
        name: contact.name,
        profilePicUrl: contact.profilePicUrl,
        threadId: last?.threadId ?? null,
        lastMessageAt: last?.receivedAt.toISOString() ?? null
      };
    }),
    total,
    nextCursor: hasMore
      ? encodeKeyCursor(page[page.length - 1].updatedAt, page[page.length - 1].id)
      : null
  };
}
