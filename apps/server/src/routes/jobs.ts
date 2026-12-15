import { PrismaClient } from "@prisma/client";
import { FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { jobIdParamsSchema, jobsSummarySchema, okResponseSchema } from "../http/schemas";
import type { JobQueue } from "../queue/jobs";
import { retryJob, summarizeJobs } from "../services/jobs";

export function registerJobRoutes(
  fastify: FastifyInstance,
  deps: { prisma: PrismaClient; driver: JobQueue["driver"] }
): void {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/jobs",
    {
      schema: {
        tags: ["jobs"],
        summary: "Background job counts and failed jobs",
        response: { 200: jobsSummarySchema }
      }
    },
    () => summarizeJobs(deps.prisma, deps.driver)
  );

  app.post(
    "/api/jobs/:id/retry",
    {
      schema: {
        tags: ["jobs"],
        summary: "Run a failed job again",
        description: "Only jobs that failed every attempt (DEAD); 409 otherwise.",
        params: jobIdParamsSchema,
        response: { 200: okResponseSchema }
      }
    },
    async (request) => {
      await retryJob(deps.prisma, request.params.id);
      return { ok: true as const };
    }
  );
}
