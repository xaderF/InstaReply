import { PrismaClient } from "@prisma/client";
import { FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { Env } from "../config/env";
import { SimpleRateLimiter, simulateIncomingDm } from "../demo/simulator";
import { simulateBodySchema, simulateResponseSchema } from "../http/schemas";

/** 20 simulated messages per 10 minutes per visitor: plenty to explore, not enough to abuse. */
export const SIMULATE_LIMIT = 20;
export const SIMULATE_WINDOW_MS = 10 * 60 * 1000;

/** True when "Simulate a DM" is offered: demo deployments and any non-production server. */
export function simulatorEnabled(env: Pick<Env, "demoMode" | "isProduction">): boolean {
  return env.demoMode || !env.isProduction;
}

export function registerDemoRoutes(
  fastify: FastifyInstance,
  deps: { prisma: PrismaClient; env: Env; now?: () => number }
): void {
  if (!simulatorEnabled(deps.env)) return;
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const limiter = new SimpleRateLimiter(SIMULATE_LIMIT, SIMULATE_WINDOW_MS, deps.now);

  app.post(
    "/api/demo/simulate",
    {
      schema: {
        tags: ["demo"],
        summary: "Pretend a customer sent a DM",
        description:
          "Signs a Meta-style webhook payload and posts it to /webhook/instagram, so the " +
          "message takes the real path (queue, drafting, policy, inbox). Only on demo or " +
          "non-production servers; limited to 20 per 10 minutes.",
        body: simulateBodySchema,
        response: { 200: simulateResponseSchema }
      }
    },
    async (request) => {
      limiter.check(request.ip);
      const result = await simulateIncomingDm(
        { prisma: deps.prisma, app: fastify, appSecret: deps.env.appSecret, requestId: request.id },
        request.body
      );
      return { ok: true as const, ...result };
    }
  );
}
