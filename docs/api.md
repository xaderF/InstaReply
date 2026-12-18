# API reference

[← Back to README](../README.md)

Public (no login):

- `GET /docs` - API docs
- `GET /health` - liveness + database check (503 when the database is down)
- `GET /metrics` - Prometheus metrics; needs a session or `Authorization: Bearer $METRICS_TOKEN`
- `GET /login`, `POST /login`
- `POST /login/demo` - one-click sign-in (demo mode only; 404 otherwise)
- `GET /webhook/instagram` - Meta subscription handshake
- `POST /webhook/instagram` - signed Meta webhook events

Requires a session (pages redirect to `/login`, `/api/*` returns `401`):

- `GET /` -> redirects to `/app`
- `GET /app`, `GET /app/*` - console (single-page app; strict Content-Security-Policy)
- `GET /app/assets/*` - console JS/CSS (hashed names, cached for a year)
- `POST /logout`
- `GET /api/app/state`
- `POST /api/app/connection/manual`
- `POST /api/app/connection/disconnect`
- `POST /api/app/contact-segment`
- `POST /api/app/policy`
- `POST /api/app/send` - manual reply to a message (goes through the same sender as the inbox)

Conversations and contacts:

- `GET /api/conversations?search=&limit=&cursor=` - one row per thread: last message, needs-review flag, last automatic reply
- `GET /api/conversations/:id` - one conversation's summary
- `POST /api/conversations/:id/reply` - body `{ text }`; sends the waiting draft with your text, or a follow-up. 422 after the 24-hour window
- `GET /api/contacts?search=&segment=&limit=&cursor=` - contacts with an exact total, filterable by segment

Background jobs:

- `GET /api/jobs` - counts (waiting, running, retrying, failed) and the jobs that failed every attempt
- `POST /api/jobs/:id/retry` - run a failed job again (409 unless it failed)

Demo:

- `POST /api/demo/simulate` - body `{ text, username | senderIgId }`; signs and posts a fake DM to the webhook. Rate-limited; only in demo mode or outside production

Approval inbox:

- `GET /api/drafts?status=PENDING&threadId=&limit=25&cursor=…` - drafts, newest first, cursor-paginated
- `GET /api/drafts/counts` - `{ pending, failed }`
- `POST /api/drafts/:id/approve` - body `{ text? }`; sends the draft (or the edited text). 409 if already handled, 422 after Meta's 24-hour window
- `POST /api/drafts/:id/reject` - body `{ reason? }`
- `POST /api/drafts/:id/regenerate` - re-draft with the template/rules/LLM chain
- `GET /api/threads/:id/messages?limit=50` - conversation history, oldest first
- `POST /api/drafts/preview` - body `{ text, segment? }`; the reply the pipeline would produce and whether it would be auto-sent. Saves and sends nothing (AI drafts are real calls)

Knowledge base:

- `GET /api/knowledge`, `POST /api/knowledge`, `PUT /api/knowledge/:id`, `DELETE /api/knowledge/:id` - facts the AI answers from, with prompt-budget usage
- `GET /api/business-profile`, `PUT /api/business-profile` - name, description, tone, sign-off

Keyword rules:

- `GET /api/rules`, `POST /api/rules`, `PUT /api/rules/:id`, `DELETE /api/rules/:id`
- `POST /api/rules/reorder` - body `{ ids }`: every rule's ID, first to last
- `POST /api/rules/test` - body `{ text, segment? }`: which rule would answer (free, changes nothing)

Analytics and live updates:

- `GET /api/analytics/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=America/Toronto` - default: the last 30 days
- `GET /api/events` - Server-Sent Events: `message.received`, `draft.created`, `draft.updated`, `connection.updated`

Every error response has the shape `{ "error": { "code", "message", "details?" } }`.

Meta OAuth: `GET /oauth/meta/start`, `GET /oauth/meta/callback`.

Browsable API docs (OpenAPI, generated from the same Zod schemas that validate requests) are at `/docs`, with the raw spec at `/docs/json`. The docs page is public; the endpoints still need a session.
