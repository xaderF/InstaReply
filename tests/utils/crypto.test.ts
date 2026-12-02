import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  safeEqual
} from "../../apps/server/src/utils/crypto";

const KEY = Buffer.alloc(32, 1);

test("encryptSecret round-trips and never stores plaintext", () => {
  const encrypted = encryptSecret("EAAB-secret-token", KEY);

  assert.ok(isEncryptedSecret(encrypted));
  assert.ok(!encrypted.includes("EAAB-secret-token"));
  assert.equal(decryptSecret(encrypted, KEY), "EAAB-secret-token");
});

test("encryptSecret uses a fresh IV each time", () => {
  assert.notEqual(encryptSecret("same", KEY), encryptSecret("same", KEY));
});

test("decryptSecret rejects a wrong key or tampered ciphertext", () => {
  const encrypted = encryptSecret("token", KEY);

  assert.throws(() => decryptSecret(encrypted, Buffer.alloc(32, 2)));

  const parts = encrypted.split(":");
  const data = Buffer.from(parts[4], "base64");
  data[0] ^= 0xff;
  parts[4] = data.toString("base64");
  assert.throws(() => decryptSecret(parts.join(":"), KEY));
});

test("decryptSecret passes legacy plaintext through unchanged", () => {
  assert.equal(decryptSecret("old_plaintext_token", KEY), "old_plaintext_token");
});

test("encryptSecret requires a 32-byte key", () => {
  assert.throws(() => encryptSecret("token", Buffer.alloc(16)));
});

test("safeEqual compares strings of any length", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("", "abc"), false);
});
