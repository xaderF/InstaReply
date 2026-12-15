/**
 * Errors that map to a specific HTTP response. Throw them from routes or services; the error
 * handler (errorHandler.ts) turns them into `{ error: { code, message } }`.
 */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(400, "validation_failed", message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Not signed in") {
    super(401, "unauthorized", message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Not found") {
    super(404, "not_found", message);
  }
}

/** The resource is in a state that doesn't allow this action, e.g. a draft that was already sent. */
export class ConflictError extends AppError {
  constructor(message: string) {
    super(409, "conflict", message);
  }
}

/** Meta only allows a standard reply within 24 hours of the customer's last message. */
export class WindowClosedError extends AppError {
  constructor(message = "The 24-hour reply window for this conversation has closed") {
    super(422, "window_closed", message);
  }
}

/** A call to another service (Instagram) failed. */
export class UpstreamError extends AppError {
  constructor(message: string) {
    super(502, "upstream_failed", message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Not allowed") {
    super(403, "forbidden", message);
  }
}

export class RateLimitedError extends AppError {
  constructor(message = "Too many requests. Try again in a few minutes.") {
    super(429, "rate_limited", message);
  }
}
