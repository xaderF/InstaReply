import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { MessageDirection } from "@prisma/client";
import { DEMO_KNOWLEDGE, seedDemoData } from "../../scripts/seed";
import { assertLocalDatabase, createTestPrisma, resetDatabase, seedDefaultRules } from "./db";

const prisma = createTestPrisma();

beforeEach(async () => {
  await resetDatabase(prisma);
  await seedDefaultRules(prisma);
});
after(() => prisma.$disconnect());

test("refuses to run against a non-local database", () => {
  assert.throws(
    () => assertLocalDatabase("postgresql://u:p@prod.example.com:5432/app"),
    /only run against localhost/
  );
  assert.doesNotThrow(() => assertLocalDatabase("postgresql://u:p@127.0.0.1:5432/app"));
});

test("demo seed creates the expected rows and is safe to re-run", async () => {
  await prisma.contact.create({ data: { senderIgId: "real_customer" } });
  await prisma.knowledgeEntry.create({ data: { title: "Real fact", content: "Keep me" } });
  const first = await seedDemoData(prisma);
  const second = await seedDemoData(prisma);

  assert.deepEqual(first, second, "deterministic: the same rows every run");
  assert.equal(await prisma.contact.count(), first.contacts + 1);
  assert.equal(await prisma.message.count(), first.messages);
  assert.equal(await prisma.knowledgeEntry.count(), DEMO_KNOWLEDGE.length + 1);
  assert.equal(await prisma.businessProfile.count(), 1);
  assert.ok(await prisma.llmCall.count());
  assert.ok(await prisma.replyDraft.count({ where: { ruleId: { not: null } } }));
  assert.ok(await prisma.contact.findUnique({ where: { senderIgId: "real_customer" } }));

  const outbound = await prisma.message.count({ where: { direction: MessageDirection.OUT } });
  assert.ok(outbound > 0);
  assert.equal(await prisma.replyPolicy.count(), 4);
});

test("the demo seed never overwrites a real business profile", async () => {
  await prisma.businessProfile.create({ data: { name: "My real shop" } });
  await seedDemoData(prisma);
  const profiles = await prisma.businessProfile.findMany();
  assert.deepEqual(
    profiles.map((p) => p.name),
    ["My real shop"]
  );
});

test("demo contacts have made-up profiles, marked as already looked up", async () => {
  await seedDemoData(prisma);
  const contacts = await prisma.contact.findMany({
    where: { senderIgId: { startsWith: "demo_" } }
  });
  assert.ok(contacts.length > 0);
  for (const contact of contacts) {
    assert.ok(contact.username, contact.senderIgId);
    assert.ok(contact.profileFetchedAt, contact.senderIgId);
  }
});
