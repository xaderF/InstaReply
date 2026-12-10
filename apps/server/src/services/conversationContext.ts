import { Message, PrismaClient } from "@prisma/client";
import { HistoryEntry } from "../types/llm";

/** At most this many earlier messages are considered... */
export const HISTORY_MAX_MESSAGES = 20;
/** ...and the oldest are dropped until their text fits this many characters (~1.5k tokens). */
export const HISTORY_MAX_CHARS = 6000;

/**
 * Earlier messages in the thread, oldest first, for the LLM prompt. Excludes the message being
 * answered and anything after it, and skips messages without text (images, stickers).
 */
export async function buildHistory(
  prisma: PrismaClient,
  message: Pick<Message, "id" | "threadId" | "receivedAt">,
  opts: { maxMessages?: number; maxChars?: number } = {}
): Promise<HistoryEntry[]> {
  const maxMessages = opts.maxMessages ?? HISTORY_MAX_MESSAGES;
  const maxChars = opts.maxChars ?? HISTORY_MAX_CHARS;

  const recent = await prisma.message.findMany({
    where: {
      threadId: message.threadId,
      id: { not: message.id },
      receivedAt: { lte: message.receivedAt },
      text: { not: null }
    },
    orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    take: maxMessages
  });

  // Walk newest to oldest, keeping messages while they fit, so trimming drops the oldest.
  const kept: HistoryEntry[] = [];
  let used = 0;
  for (const entry of recent) {
    const text = entry.text?.trim() ?? "";
    if (!text) continue;
    if (used + text.length > maxChars) break;
    used += text.length;
    kept.push({ direction: entry.direction, text, at: entry.receivedAt });
  }

  return kept.reverse();
}
