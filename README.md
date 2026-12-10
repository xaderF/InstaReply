# InstaReply

[![CI](https://github.com/xaderF/InstaReply/actions/workflows/ci.yml/badge.svg)](https://github.com/xaderF/InstaReply/actions/workflows/ci.yml)

Instagram DM auto-responder MVP built to demonstrate practical backend + LLM integration skills for internships/co-op recruiting.

This is intentionally an MVP, not a production-ready SaaS.

## What This Project Demonstrates

- Secure webhook ingestion with HMAC verification (`X-Hub-Signature-256`)
- Async queue-based processing (fast webhook ACK + background work)
- Idempotent persistence with Prisma + PostgreSQL
- Rule-first reply drafting with OpenAI fallback
- Segment-based automation policies (`FRIEND`, `KNOWN`, `STRANGER`, `VIP`)
- Meta webhook subscription handshake (`hub.challenge` verification)
- Password-protected console with signed, httpOnly session cookies (deny-by-default routing, login rate limiting)
- AES-256-GCM encryption at rest for Instagram access tokens
- Meta OAuth with a CSRF-safe `state` parameter
- Pluggable LLM providers (OpenAI or Anthropic) behind one interface
- React console (`/app`) for Instagram connection + policy/contact/reply controls

## Stack

- Node.js + TypeScript
- Fastify
- Prisma + PostgreSQL
- OpenAI API (`chat.completions`) or Anthropic API (Claude, structured outputs)
- Meta Graph API (Instagram outbound messaging)

## Verified Status (December 2, 2026)

- `npm run test` -> 72/72 server unit tests passing (no database needed)
- `npm run test:web` -> 18/18 console tests passing (Vitest + Testing Library: API client, labels, countdown, inbox send/reject/rollback)
- `npm run test:integration` -> 30/30 passing against a real Postgres, including two simultaneous sends of one draft (exactly one goes out)
- `npm run test:coverage:all` (both suites) -> 96% of lines, 88% of branches, 92% of functions
- `npm run typecheck` (source, tests and scripts), `npm run lint`, `npm run format:check` and `npm run build` -> pass
- `npm run perf:webhook` -> passes (quick benchmark)
- `npx prisma migrate deploy` on a fresh Postgres 16 database -> applies `0_init` and `1_add_indexes`
- Manual smoke test against a real server + database: login/logout, webhook verification, signed webhook ingestion, token encryption, `/health` returning 503 when the database is down, clean shutdown on SIGTERM, demo seed data showing in the console
- Docker image builds, applies migrations on start, serves the console, and shuts down cleanly on `docker stop`
- CI (GitHub Actions) runs typecheck, lint, format check, tests and build on every push and pull request

## Prerequisites

- Node.js 20+ (tested with Node 25.3.0)
- npm
- PostgreSQL 14+
- Optional: `ngrok` if you want external webhook callbacks into local dev

## Environment Variables

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Set these values:

| Variable | Required | What it is |
|---|---|---|
| `PORT` | no | Local server port (default `3000`) |
| `NODE_ENV` | no | Set to `production` to mark cookies `Secure` (HTTPS only) |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `ADMIN_PASSWORD` | yes | Password for the `/app` console (8+ characters) |
| `SESSION_SECRET` | yes | Signs session cookies, 32+ characters: `openssl rand -hex 32` |
| `TOKEN_ENCRYPTION_KEY` | yes | Encrypts stored access tokens, 32 bytes base64: `openssl rand -base64 32` |
| `APP_SECRET` | yes | Meta app secret, used to verify webhook signatures |
| `META_VERIFY_TOKEN` | yes | Any string you choose; enter the same value as the webhook "Verify token" in the Meta dashboard |
| `META_ACCESS_TOKEN` | no | Fallback token for outbound messages if no account is connected in the console |
| `META_IG_BUSINESS_ACCOUNT_ID` | no | Fallback IG business account ID |
| `META_APP_ID` / `META_APP_SECRET` | for OAuth | Needed for the "Connect with Meta" button |
| `META_APP_REDIRECT_URI` | no | Explicit OAuth callback URL (otherwise inferred from the request host) |
| `LLM_PROVIDER` | no | `openai` (default) or `anthropic` |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | if `openai` | Default model `gpt-4.1-mini` |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | if `anthropic` | Default model `claude-opus-5-5` |

Note: for local-only testing without real Meta/LLM calls, the Meta and LLM values can be placeholders. `DATABASE_URL` must point to a working Postgres, and the three console secrets must be real values in the right format (the server refuses to start otherwise).

Keep `TOKEN_ENCRYPTION_KEY` stable: tokens saved with one key can't be decrypted with another (you'd need to reconnect the Instagram account). Tokens saved before encryption was added are encrypted automatically on the next startup.

## Local Setup

1. Install dependencies:
```bash
npm install
```

2. Start Postgres (Docker Compose; matches the `DATABASE_URL` in `.env.example`):
```bash
npm run db:up
```

3. Apply migrations and generate the Prisma client:
```bash
npm run prisma:deploy
npm run prisma:generate
```

If your database was created earlier with `npx prisma db push`, mark the initial migration as already applied once instead:
```bash
npx prisma migrate resolve --applied 0_init
```

When you change `prisma/schema.prisma`, create a new migration with `npm run prisma:migrate -- --name describe_the_change`.

4. Start the server:
```bash
npm run dev
```

5. Smoke test (`{"ok":true,"database":"up"}`, or a 503 if Postgres is unreachable):
```bash
curl http://localhost:3000/health
```

6. Optional: load demo data so the console isn't empty (fake contacts and conversations, no Instagram account needed; re-running replaces only the demo rows):
```bash
npm run seed
```

7. Build the console once (`npm run build`), then open it and sign in with `ADMIN_PASSWORD`:
`http://localhost:3000/app`

   While working on the console, run `npm run web:dev` alongside `npm run dev` and open `http://localhost:5173/app/` instead. It reloads on save and forwards API calls to the server on :3000.

### Or run everything in Docker

```bash
cp .env.example .env   # then fill in the secrets
docker compose up --build
```

This starts Postgres and the app on `http://localhost:3000`, and the app applies migrations on start. To add demo data, run `npm run seed` from your machine (Postgres is published on port 5432).

## How To Test Locally

### 1) Automated checks

```bash
npm run test
npm run test:coverage
npm run typecheck
npm run lint
npm run format:check

# integration tests (Docker): start the throwaway test database once, then run
npm run db:test:up
npm run test:integration
npm run build
npm run perf:webhook
```

### 2) Manual webhook simulation (no Meta dashboard needed)

1. Keep server running locally.
2. Export your app secret from `.env`:
```bash
export APP_SECRET='your_meta_app_secret'
```
3. Send a signed Instagram-style webhook event:
```bash
BODY='{"object":"instagram","entry":[{"id":"ig_biz","messaging":[{"sender":{"id":"user_123"},"recipient":{"id":"ig_biz"},"timestamp":1700000000000,"conversation":{"id":"thread_user_123"},"message":{"mid":"mid_local_001","text":"How much does this cost?"}}]}]}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$APP_SECRET" -hex | awk '{print $NF}')

curl -i http://localhost:3000/webhook/instagram \
  -H "content-type: application/json" \
  -H "x-hub-signature-256: sha256=$SIG" \
  -d "$BODY"
```

4. Open `/app` and confirm the inbound message and suggested reply were recorded.

Tip: If you do not want outbound API calls during local testing, set `STRANGER` policy `Auto send` off in `/app` before sending events.

## Running Against Real Meta Webhooks

1. Run app locally: `npm run dev`
2. Expose with ngrok: `ngrok http 3000`
3. In the Meta app dashboard, set the webhook callback URL to
`https://<your-ngrok-id>.ngrok.io/webhook/instagram` and the verify token to your `META_VERIFY_TOKEN`.
Meta calls `GET /webhook/instagram` with a challenge; the server echoes it back only if the token matches.
4. Send real DMs and monitor `/app` + logs

You can check the handshake yourself:
```bash
curl "http://localhost:3000/webhook/instagram?hub.mode=subscribe&hub.verify_token=$META_VERIFY_TOKEN&hub.challenge=42"
# -> 42
```

## Deploy

The `Dockerfile` builds a production image (multi-stage, runs as a non-root user). On start it applies pending migrations, then starts the server. It runs on any host that takes a Docker image, such as Render, Fly.io or Railway:

1. Create a Postgres database on the host and set `DATABASE_URL`.
2. Set the other environment variables from the table above. Generate fresh `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY` values for production rather than reusing local ones.
3. Serve it over HTTPS. With `NODE_ENV=production` (the image default), session cookies are HTTPS-only, so login won't work over plain HTTP. Meta also requires an HTTPS webhook URL.
4. Use `GET /health` as the health check: it returns 503 when the database is unreachable.
5. In the Meta dashboard, set the webhook callback to `https://<your-domain>/webhook/instagram` with your `META_VERIFY_TOKEN`, and the OAuth redirect to `https://<your-domain>/oauth/meta/callback`.

## NPM Scripts

- `npm run dev` - start dev server with watch mode
- `npm run web:dev` - console dev server with hot reload (`http://localhost:5173/app/`)
- `npm run build` - compile the server into `dist/` and build the console into `apps/web/dist/`
- `npm run start` - run compiled server
- `npm run test` - run Node test suite via `tsx`
- `npm run test:web` - console tests (Vitest)
- `npm run test:coverage` - run the unit tests with a coverage report
- `npm run test:integration` - run integration tests against the test database (`TEST_DATABASE_URL`, default `localhost:55433`; refuses non-local hosts)
- `npm run test:coverage:all` - coverage for unit + integration tests
- `npm run db:test:up` / `npm run db:test:down` - start/stop the in-memory test Postgres
- `npm run typecheck` - type-check server, tests, scripts and the console
- `npm run lint` - ESLint
- `npm run format` / `npm run format:check` - Prettier
- `npm run seed` - load demo contacts and conversations (refuses to run with `NODE_ENV=production`)
- `npm run db:up` / `npm run db:down` - start/stop the local Postgres container
- `npm run prisma:migrate` - create and apply a new migration in development
- `npm run prisma:deploy` - apply existing migrations (fresh setup, CI, production)
- `npm run prisma:generate` - generate Prisma client
- `npm run perf:webhook` - run quick webhook benchmark
- `npm run perf:webhook:resume` - run multi-scenario benchmark and save report

## API Endpoints

Public (no login):

- `GET /docs` - API docs
- `GET /health` - liveness + database check (503 when the database is down)
- `GET /login`, `POST /login`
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

Approval inbox:

- `GET /api/drafts?status=PENDING&limit=25&cursor=…` - drafts, newest first, cursor-paginated
- `GET /api/drafts/counts` - `{ pending, failed }`
- `POST /api/drafts/:id/approve` - body `{ text? }`; sends the draft (or the edited text). 409 if already handled, 422 after Meta's 24-hour window
- `POST /api/drafts/:id/reject` - body `{ reason? }`
- `POST /api/drafts/:id/regenerate` - re-draft with the template/rules/LLM chain
- `GET /api/threads/:id/messages?limit=50` - conversation history, oldest first

Every error response has the shape `{ "error": { "code", "message", "details?" } }`.

Browsable API docs (OpenAPI, generated from the same Zod schemas that validate requests) are at `/docs`, with the raw spec at `/docs/json`. The docs page is public; the endpoints still need a session.
- `GET /oauth/meta/start`
- `GET /oauth/meta/callback`

## Repo Layout

```text
apps/web/src/                 console: Vite + React + TypeScript + TanStack Query
  api/                        fetch client, query hooks, types shared with the server
  app/                        router, providers, query client
  components/ui/              Button, Card, Badge, Switch, SegmentedControl, …
  components/domain/          segment/status/connection badges, avatar
  components/layout/          AppShell (sidebar)
  features/                   one folder per page: inbox, overview, contacts, policies, connection, settings
  lib/                        formatting, plain-English labels, display settings
  styles/tokens.css           every color, radius, shadow and spacing value (restyle here)
apps/server/src/
  config/env.ts               env validation (zod)
  db/prisma.ts
  plugins/auth.ts             login, sessions, route guard
  plugins/securityHeaders.ts  nosniff, anti-framing, referrer policy, HSTS in production
  http/                       Zod schemas (shared with the frontend), typed errors, error handler, /docs
  queue/inMemoryQueue.ts
  routes/
    webhook.ts                Meta webhook verify + ingest, background worker
    api.ts                    JSON API for the console
    console.ts                serves the built console (apps/web/dist) under /app
    oauth.ts                  Meta OAuth (with state)
    drafts.ts                 approval inbox endpoints
  services/
    connection.ts             IG connection + token encryption/decryption
    replySender.ts            the only code that sends replies (atomic claim, 24h window)
    drafting.ts               template → rule → LLM choice, hold reasons
    conversationContext.ts    thread history for the LLM prompt, trimmed to a budget
    drafts.ts                 inbox queries, pagination, reject/regenerate
    consoleState.ts           builds the console's state payload
    metaGraph.ts              Graph API version (one place to bump) + request timeout
    metaOauth.ts              Meta OAuth/Graph helpers
    llm.ts, llmAnthropic.ts   LLM providers behind one interface
    llmShared.ts              shared prompt + fallback draft
    ig.ts, policy.ts, rules.ts
  utils/                      crypto, html escaping, signature check, errors
prisma/schema.prisma
prisma/migrations/
scripts/seed.ts               demo data
scripts/perf/webhookBench.ts
Dockerfile, docker-compose.yml, docker-compose.test.yml
tests/                        unit tests (*.test.ts); tests/integration/ uses real Postgres (*.itest.ts)
docs/roadmap.md               feature plan
```

## Current Limitations

- In-memory queue only (no durable broker or retries)
- Single operator account (one shared password, no per-user accounts)
- Single Instagram connection per deployment
- Login rate limiting is in-memory (resets on restart, per server instance)
- Designed as a backend MVP for portfolio/demo use

See [`docs/roadmap.md`](docs/roadmap.md) for planned features.
