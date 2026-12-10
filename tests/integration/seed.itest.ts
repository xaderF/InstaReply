import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { MessageDirection } from "@prisma/client";
import { DEMO_CONVERSATIONS, seedDemoData } from "../../scripts/seed";
import { assertLocalDatabase, createTestPrisma, resetDatabase } from "./db";

const prisma = createTestPrisma();

beforeEach(() => resetDatabase(prisma));
after(() => prisma.$disconnect());

test("refuses to run against a non-local database", () => {
  assert.throws(
    () => assertLocalDatabase("postgresql://u:p@prod.example.com:5432/app"),
    /only run against localhost/
  );
  assert.doesNotThrow(() => assertLocalDatabase("postgresql://u:p@127.0.0.1:5432/app"));
});

test("demo seed creates the expected rows and is safe to re-run", async () => {
  const expectedMessages = DEMO_CONVERSATIONS.reduce((n, c) => n + c.messages.length, 0);

  await prisma.contact.create({ data: { senderIgId: "real_customer" } });
  await seedDemoData(prisma);
  await seedDemoData(prisma);

  assert.equal(await prisma.contact.count(), DEMO_CONVERSATIONS.length + 1);
  assert.equal(await prisma.message.count(), expectedMessages);
  assert.ok(await prisma.contact.findUnique({ where: { senderIgId: "real_customer" } }));

  const outbound = await prisma.message.count({ where: { direction: MessageDirection.OUT } });
  assert.ok(outbound > 0);
  assert.equal(await prisma.replyPolicy.count(), 4);
});
