import { Contact, PrismaClient } from "@prisma/client";
import { FastifyBaseLogger } from "fastify";
import { toErrorMessage } from "../utils/errors";
import { IgService } from "./ig";

/** Profile pictures from Meta are signed URLs that expire, so look profiles up again weekly. */
export const PROFILE_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Fills in a contact's Instagram username, name and picture. Best effort: a failed lookup is
 * logged and recorded (profileFetchedAt), so it isn't retried on every message, and the
 * console falls back to the account ID.
 */
export async function ensureContactProfile(
  deps: { prisma: PrismaClient; ig: IgService; logger: FastifyBaseLogger },
  contact: Contact,
  now = new Date()
): Promise<Contact> {
  if (!deps.ig.getProfile) return contact;
  const fresh =
    contact.profileFetchedAt &&
    now.getTime() - contact.profileFetchedAt.getTime() < PROFILE_REFRESH_MS;
  if (fresh) return contact;

  try {
    const profile = await deps.ig.getProfile(contact.senderIgId);
    return await deps.prisma.contact.update({
      where: { id: contact.id },
      data: { ...profile, profileFetchedAt: now }
    });
  } catch (error) {
    deps.logger.warn(
      { senderIgId: contact.senderIgId, error: toErrorMessage(error) },
      "Profile lookup failed"
    );
    return deps.prisma.contact.update({
      where: { id: contact.id },
      data: { profileFetchedAt: now }
    });
  }
}

/** "@maya" when the username is known, otherwise the raw account ID. */
export function displayHandle(contact: { senderIgId: string; username?: string | null }): string {
  return contact.username ? `@${contact.username}` : contact.senderIgId;
}
