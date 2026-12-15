import { ValidationError } from "../http/errors";

/**
 * Opaque cursors for keyset pagination on (timestamp, id), newest first. The id breaks ties, so
 * two rows with the same timestamp are never skipped or repeated between pages.
 */
export function encodeKeyCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString("base64url");
}

export function decodeKeyCursor(cursor: string): { at: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const at = new Date(iso ?? "");
  if (!id || Number.isNaN(at.getTime())) {
    throw new ValidationError("Invalid cursor");
  }
  return { at, id };
}
