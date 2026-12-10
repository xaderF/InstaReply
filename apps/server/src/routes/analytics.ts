import { FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { analyticsQuerySchema, analyticsSummarySchema } from "../http/schemas";
import { AnalyticsService } from "../services/analytics";

export function registerAnalyticsRoutes(
  fastify: FastifyInstance,
  deps: { analytics: AnalyticsService }
): void {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/analytics/summary",
    {
      schema: {
        tags: ["analytics"],
        summary: "Volume, automation, reply times and AI usage for a date range",
        description:
          "`from`/`to` are inclusive local dates in `tz` (default: the last 30 days, UTC). " +
          "Cached for 60 seconds.",
        querystring: analyticsQuerySchema,
        response: { 200: analyticsSummarySchema }
      }
    },
    async (request) => deps.analytics.summary(request.query)
  );
}
