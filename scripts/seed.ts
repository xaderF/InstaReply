/**
 * Loads demo contacts, conversations and analytics history (see apps/server/src/demo).
 *
 *   npm run seed
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { seedDemoData } from "../apps/server/src/demo/demoData";

export * from "../apps/server/src/demo/demoData";

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production" && process.env.DEMO_MODE !== "true") {
    throw new Error("Refusing to seed demo data with NODE_ENV=production (unless DEMO_MODE=true).");
  }

  const prisma = new PrismaClient();
  try {
    const result = await seedDemoData(prisma);
    console.log(
      `Seeded ${result.contacts} demo contacts and ${result.messages} messages. Open /app to see them.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
