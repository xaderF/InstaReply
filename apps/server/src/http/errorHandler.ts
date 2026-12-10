import { FastifyError, FastifyInstance } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { AppError } from "./errors";
import type { ErrorResponse } from "./schemas";

export function errorBody(code: string, message: string, details?: unknown): ErrorResponse {
  return { error: details === undefined ? { code, message } : { code, message, details } };
}

/** Every error leaves the server as `{ error: { code, message, details? } }`. */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send(errorBody(error.code, error.message, error.details));
    }

    if (hasZodFastifySchemaValidationErrors(error)) {
      const details = error.validation.map((issue) => ({
        path: issue.instancePath || "/",
        message: issue.message ?? "Invalid value"
      }));
      return reply.code(400).send(errorBody("validation_failed", "Invalid request", details));
    }

    // Fastify's own client errors (malformed JSON, wrong content type, body too large).
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send(errorBody("bad_request", error.message));
    }

    request.log.error({ err: error }, "Unhandled error");
    return reply.code(500).send(errorBody("internal", "Something went wrong"));
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send(errorBody("not_found", `No route for ${request.method} ${request.url}`));
  });
}
