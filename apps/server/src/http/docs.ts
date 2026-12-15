import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { FastifyInstance } from "fastify";
import { jsonSchemaTransform } from "fastify-type-provider-zod";
import { SESSION_COOKIE } from "../plugins/auth";

export const DOCS_PREFIX = "/docs";

/** Only the JSON API is documented; pages, login and OAuth redirects are left out. */
const DOCUMENTED = /^\/api\//;

/**
 * OpenAPI docs generated from the routes' Zod schemas, browsable at /docs. Must be registered
 * before the routes so it sees them. The docs are public; the endpoints they describe still
 * need a session.
 */
export async function registerApiDocs(app: FastifyInstance): Promise<void> {
  await app.register(swagger, {
    openapi: {
      info: {
        title: "InstaReply API",
        description:
          "JSON API behind the InstaReply console. Sign in at /login first: requests are " +
          "authenticated with the session cookie. Errors always have the shape " +
          "`{ error: { code, message, details? } }`.",
        version: "1.0.0"
      },
      tags: [
        { name: "inbox", description: "Drafted replies waiting for a decision" },
        { name: "conversations", description: "Conversation threads and manual replies" },
        { name: "contacts", description: "People who have messaged, and their segments" },
        { name: "console", description: "Connection, contacts and reply policies" },
        { name: "demo", description: "Simulated messages (demo and non-production servers)" },
        { name: "jobs", description: "Background jobs: counts, failures, retries" }
      ],
      components: {
        securitySchemes: {
          session: { type: "apiKey", in: "cookie", name: SESSION_COOKIE }
        }
      },
      security: [{ session: [] }]
    },
    transform: (input) => {
      const transformed = jsonSchemaTransform(input);
      if (!DOCUMENTED.test(input.url)) {
        return { ...transformed, schema: { ...transformed.schema, hide: true } };
      }
      return transformed;
    }
  });

  await app.register(swaggerUi, { routePrefix: DOCS_PREFIX });
}
