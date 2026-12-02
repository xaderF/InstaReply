import crypto from "node:crypto";

/**
 * AES-256-GCM encryption for secrets stored in the database (e.g. Instagram access tokens).
 *
 * Stored format: `enc:v1:<iv>:<authTag>:<ciphertext>` (each part base64).
 * - A fresh random 12-byte IV is used for every encryption.
 * - GCM's auth tag means tampered ciphertext fails to decrypt instead of returning garbage.
 * - The `v1` prefix leaves room to rotate algorithms or keys later.
 */
const PREFIX = "enc:v1:";
const IV_BYTES = 12;

export function isEncryptedSecret(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function encryptSecret(plaintext: string, key: Buffer): string {
  assertKey(key);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString("base64")}:${authTag.toString("base64")}:${ciphertext.toString("base64")}`;
}

/**
 * Decrypts a value produced by `encryptSecret`. Values without the `enc:v1:` prefix are
 * treated as legacy plaintext and returned unchanged, so rows written before encryption
 * was added keep working until `encryptLegacyTokens` re-saves them.
 */
export function decryptSecret(stored: string, key: Buffer): string {
  if (!isEncryptedSecret(stored)) return stored;
  assertKey(key);

  const parts = stored.slice(PREFIX.length).split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted secret");
  }

  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final()
  ]).toString("utf8");
}

function assertKey(key: Buffer): void {
  if (key.length !== 32) {
    throw new Error("Encryption key must be exactly 32 bytes");
  }
}

/**
 * Constant-time string comparison for secrets (passwords, verify tokens). Hashing first
 * makes both inputs the same length, so timingSafeEqual never throws and length isn't leaked.
 */
export function safeEqual(candidate: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(candidate).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
