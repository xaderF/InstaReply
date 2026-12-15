import { PrismaClient } from "@prisma/client";
import { FastifyBaseLogger } from "fastify";
import { DEMO_PREFIX, seedDemoData } from "./demoData";

/**
 * Demo deployments: load the demo data on boot if it isn't there, then reload it every
 * `hours` so visitors always find a tidy inbox. Only rows with "demo_" IDs are replaced, which
 * includes simulated messages and the stubbed replies to them.
 */
export async function startDemoResets(
  prisma: PrismaClient,
  logger: FastifyBaseLogger,
  hours: number
): Promise<() => void> {
  const reset = async () => {
    try {
      const result = await seedDemoData(prisma);
      logger.info(result, "Demo data reloaded");
    } catch (error) {
      logger.error({ error }, "Demo data reload failed");
    }
  };

  const seeded = await prisma.contact.count({ where: { senderIgId: { startsWith: DEMO_PREFIX } } });
  if (seeded === 0) await reset();

  if (hours <= 0) return () => {};
  const timer = setInterval(() => void reset(), hours * 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
