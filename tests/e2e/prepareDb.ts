/**
 * Before the end-to-end server starts: migrate the (local) test database and empty it. The
 * server then starts in DEMO_MODE and loads the demo data itself, as a demo deployment would.
 */
import { createTestPrisma, resetDatabase, seedDefaultRules } from "../integration/db";

async function main(): Promise<void> {
  const prisma = createTestPrisma();
  try {
    await resetDatabase(prisma);
    await seedDefaultRules(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
