# InstaReply

[![CI](https://github.com/xaderF/InstaReply/actions/workflows/ci.yml/badge.svg)](https://github.com/xaderF/InstaReply/actions/workflows/ci.yml)

An Instagram DM assistant for small businesses. Customer messages arrive through Meta's signed webhook, get a reply from a keyword rule or an LLM that answers from the business's own facts, and are either sent automatically or held in an approval inbox, depending on who the customer is.

Built as a portfolio project to show backend, LLM-integration and frontend work end to end. It is an MVP, not a production SaaS.

![Approval inbox](docs/screenshots/inbox.png)

| Conversation with a held draft | Simulate a DM (demo mode) |
|---|---|
| ![Conversation](docs/screenshots/conversation.png) | ![Simulate a DM](docs/screenshots/simulate.png) |

| Knowledge base the AI answers from | Analytics |
|---|---|
| ![Knowledge](docs/screenshots/knowledge.png) | ![Analytics](docs/screenshots/analytics.png) |

## Try it

The fastest way to see it working is demo mode: no Instagram account and no AI key needed.

```bash
npm install && npm run db:up && npm run prisma:deploy && npm run build
DEMO_MODE=true LLM_PROVIDER=none npm start     # with the secrets from .env.example filled in
```

Open `http://localhost:3000/app`, click **Explore the demo**, then **Simulate a DM**. The message is signed and posted to the real webhook endpoint, so it takes the same path as a real DM: queue, worker, rule or AI, reply policy, inbox, and a live update to the browser.

Things to try:

- Send "How much is the large tote?" as a new customer. The pricing rule answers and, because Strangers auto-send, it's sent straight away.
- Send "I want a refund" as `@jordan_runs` (a VIP). VIP replies always wait, so it shows up in the inbox with the reason and a link to the policy that held it.
- In the inbox, use `J`/`K` to move between drafts, `E` to edit, and `Cmd/Ctrl+Enter` to send.

To host the demo, [`render.yaml`](render.yaml) is a Render Blueprint: it creates the database and a Docker web service with `DEMO_MODE=true`, generated secrets and a data reset every 6 hours.

## How it works

```mermaid
flowchart LR
    IG[Instagram DM] -->|signed webhook| WH["POST /webhook/instagram<br/>HMAC check, dedupe"]
    SIM["Simulate a DM<br/>(demo)"] -->|signed webhook| WH
    WH -->|"stored, then ack"| Q[["Job queue (Postgres)<br/>SKIP LOCKED, backoff, dead-letter"]]
    Q --> W[Worker]
    W --> D{"Segment template?<br/>Keyword rule?<br/>Else LLM + business facts"}
    D --> P{"Reply policy<br/>for the contact's segment"}
    P -->|auto-send| S["replySender<br/>atomic claim, 24h window"]
    P -->|hold| INBOX[(Approval inbox)]
    INBOX -->|approve / edit| S
    S --> GRAPH[Meta Graph API]
    W -. events .-> SSE[SSE stream] -.-> UI[React console]
    DB[(Postgres)] --- W
    DB --- S
```

## What it demonstrates

- **Webhook ingestion done properly:** HMAC verification (`X-Hub-Signature-256`) on the raw body, and an acknowledgement only once the job is safely stored
- **A durable job queue in Postgres:** jobs claimed with `FOR UPDATE SKIP LOCKED` (several instances can share it), retries with exponential backoff, a dead-letter list with one-click retry, abandoned-job recovery and graceful shutdown
- **An idempotent worker:** running a message twice, at once or after a crash, never double-replies; an interrupted run carries on where it stopped (tested with concurrent runs against real Postgres)
- **Retrieval with an eval set:** once the knowledge base outgrows the prompt budget, Postgres full-text search puts the most relevant facts first (recall@3 97%; the answer reaches the prompt for 100% of eval questions vs 53% without search; `npm run eval:knowledge`)
- **Meta token lifecycle:** OAuth tokens are swapped for long-lived ones and renewed by a scheduled job before they expire; the console warns when one is about to run out
- **Reply drafting:** segment template, then keyword rules (editable and reorderable in the console), then the LLM, which answers from a business knowledge base and holds the reply when the answer isn't there. Pluggable OpenAI or Anthropic providers behind one interface, with prompt caching and every call recorded
- **Safe sending:** one module sends replies; it claims a draft atomically so two clicks can't send twice, and it enforces Meta's 24-hour reply window
- **Approval inbox and conversations:** edit/send, regenerate or reject drafts with optimistic updates and rollback; a full conversation view with manual replies; keyboard shortcuts; every "held" reason links to the setting that caused it
- **Live updates** over Server-Sent Events
- **Observability:** every request gets an ID (or keeps a valid incoming `x-request-id`) that travels with the message into its background job, so one `grep` shows a DM's whole path from webhook to reply. `GET /metrics` serves Prometheus metrics (HTTP latency, webhook results, job outcomes and queue depth, auto-sent vs held drafts, Instagram send latency, AI calls, latency and tokens) from a small built-in registry
- **Analytics in SQL:** automation rate, reply-time percentiles, draft sources, AI token usage and cost, time-zone-correct daily buckets
- **Security:** password-protected console with signed httpOnly cookies and deny-by-default routing, login rate limiting, AES-256-GCM encryption for stored access tokens, Meta OAuth with a CSRF-safe `state`, strict Content-Security-Policy
- **Demo mode** that is safe to put on the internet: one-click sign-in, Instagram sends stubbed out, account settings locked, a rate-limited simulator, scheduled data resets
- **Testing at every level:** unit tests, integration tests against real Postgres (including concurrent sends), component tests, and Playwright end-to-end tests on desktop and phone viewports, all in CI

## Stack

- Node.js + TypeScript, Fastify, Zod (request validation, response schemas and OpenAPI docs from one source)
- Prisma + PostgreSQL
- React 19 + Vite + TanStack Query, CSS modules
- OpenAI or Anthropic APIs; Meta Graph API
- node:test, Vitest + Testing Library, Playwright; GitHub Actions; Docker

## Verified status (December 14, 2026)

- `npm run test` -> 118/118 server unit tests
- `npm run test:web` -> 71/71 console tests (Vitest + Testing Library)
- `npm run test:integration` -> 101/101 against a real Postgres: simultaneous sends of one draft (exactly one goes out), the same message processed twice at once or after a crash (one reply), two queue workers sharing the job table (every job runs once), retries and dead-lettering, token renewal, the retrieval eval, live events over a real HTTP stream, analytics with exact numbers and time-zone edge cases, conversation paging and search, the demo simulator through the full pipeline
- `npm run test:e2e` -> 10/10 Playwright tests against the built app in demo mode (desktop and phone): simulated DMs auto-sent and held, editing and sending from a conversation, keyboard shortcuts, demo lockdown, no sideways scrolling or console errors on any page
- `npm run typecheck`, `npm run lint`, `npm run format:check` and `npm run build` -> pass
- CI runs all of the above on every push and pull request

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
| `LLM_PROVIDER` | no | `openai` (default), `anthropic`, or `none` (no AI calls: rules answer, everything else waits for review) |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | if `openai` | Default model `gpt-4.1-mini` |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | if `anthropic` | Default model `claude-opus-5-5` |
| `METRICS_TOKEN` | no | Bearer token for a scraper to read `GET /metrics` (signed-in sessions can always open it) |
| `QUEUE_DRIVER` | no | `postgres` (default): durable jobs with retries. `memory`: lost on restart, for tests |
| `DEMO_MODE` | no | `true` for a public demo: one-click sign-in, simulated DMs, nothing sent to Instagram, account settings locked |
| `DEMO_RESET_HOURS` | no | In demo mode, reload the demo data this often (default `6`; `0` = never) |
| `LLM_PRICE_INPUT_PER_MTOK`, `LLM_PRICE_OUTPUT_PER_MTOK`, `LLM_PRICE_CACHE_READ_PER_MTOK`, `LLM_PRICE_CACHE_WRITE_PER_MTOK` | no | USD per million tokens, from your provider's pricing page. Only used for the analytics spend estimate; leave empty to see token counts only |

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

6. Optional: load demo data so the console isn't empty (fake contacts and conversations, no Instagram account needed; re-running replaces only the demo rows). Outside production, the console's **Simulate a DM** button also works, so you can try the pipeline without Meta:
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

# end-to-end (needs the test database, a build and Google Chrome)
npm run test:e2e
# refresh the README screenshots
npm run screenshots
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

For the public demo, use the Render Blueprint in [`render.yaml`](render.yaml) (see "Try it").

For a real account, the `Dockerfile` builds a production image (multi-stage, runs as a non-root user). On start it applies pending migrations, then starts the server. It runs on any host that takes a Docker image, such as Render, Fly.io or Railway:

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
- `npm run test:e2e` - Playwright end-to-end tests (builds must be current: `npm run build`)
- `npm run screenshots` - regenerate `docs/screenshots/`
- `npm run eval:knowledge` - knowledge retrieval eval report (uses the local test database)
- `npm run seed` - load demo contacts and conversations (refuses to run with `NODE_ENV=production`)
- `npm run db:up` / `npm run db:down` - start/stop the local Postgres container
- `npm run prisma:migrate` - create and apply a new migration in development
- `npm run prisma:deploy` - apply existing migrations (fresh setup, CI, production)
- `npm run prisma:generate` - generate Prisma client
- `npm run perf:webhook` - run quick webhook benchmark
- `npm run perf:webhook:resume` - run multi-scenario benchmark (in-memory queue) and save report
- `npm run perf:webhook:postgres` - the same with the durable Postgres queue, as in production (local test database)

## API Endpoints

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

## Repo Layout

```text
apps/web/src/                 console: Vite + React + TypeScript + TanStack Query
  api/                        fetch client, query hooks, types shared with the server
  app/                        router, providers, query client
  components/ui/              Button, Card, Badge, Dialog, Switch, SegmentedControl, …
  components/domain/          segment/status/connection badges, avatar, segment picker
  components/layout/          AppShell (grouped sidebar, demo banner)
  features/                   one folder per page: inbox, conversations, knowledge, rules, policies,
                              analytics, contacts, connection, settings; demo/ (Simulate a DM)
  lib/                        formatting, plain-English labels, display names, storage
  styles/tokens.css           every color, radius, shadow and spacing value (restyle here)
apps/server/src/
  config/env.ts               env validation (zod)
  db/prisma.ts
  plugins/auth.ts             login, sessions, route guard
  observability/               request IDs, Prometheus metrics registry, GET /metrics
  plugins/securityHeaders.ts  nosniff, anti-framing, referrer policy, HSTS in production
  http/                       Zod schemas (shared with the frontend), typed errors, error handler, /docs
  queue/
    jobs.ts                   job names, payloads, retry backoff
    postgresQueue.ts          durable queue: SKIP LOCKED claims, retries, dead-letter, recovery
    memoryQueue.ts            the same interface in memory (QUEUE_DRIVER=memory)
  routes/
    webhook.ts                Meta webhook verify + ingest, background worker
    api.ts                    JSON API for the console
    console.ts                serves the built console (apps/web/dist) under /app
    oauth.ts                  Meta OAuth (with state)
    drafts.ts                 approval inbox endpoints + reply preview
    knowledge.ts              knowledge base + business profile
    rules.ts                  keyword rules (CRUD, reorder, test)
    analytics.ts              analytics summary
    events.ts                 Server-Sent Events stream
    conversations.ts          conversations + contacts lists, reply in a thread
    demo.ts                   Simulate a DM
  demo/
    demoData.ts               demo business, contacts and conversations
    simulator.ts              builds and signs a fake webhook, rate limiter
    reset.ts                  scheduled demo-data reloads
  services/
    connection.ts             IG connection + token encryption/decryption
    replySender.ts            the only code that sends replies (atomic claim, 24h window)
    drafting.ts               template → rule → LLM choice, hold reasons
    knowledge.ts              business facts → prompt context, with a character budget and cache
    knowledgeSearch.ts        full-text retrieval of relevant facts (GIN expression index)
    rules.ts                  keyword matching + database-backed rules with a cache
    events.ts                 in-process event bus for live updates
    analytics.ts              SQL metrics (time-zone aware), cached 60s
    conversationContext.ts    thread history for the LLM prompt, trimmed to a budget
    drafts.ts                 inbox queries, pagination, reject/regenerate
    conversations.ts          one-row-per-thread summaries in SQL, keyset pagination
    contacts.ts               contact search and segment filter
    profiles.ts               Instagram username/name/photo lookup, refreshed weekly
    jobs.ts                   job counts, failed-job list and retry
    tokenRefresh.ts           renews the Meta access token before it expires
    consoleState.ts           builds the console's state payload
    metaGraph.ts              Graph API version (one place to bump) + request timeout
    metaOauth.ts              Meta OAuth/Graph helpers
    llm.ts, llmAnthropic.ts   LLM providers behind one interface
    llmShared.ts              shared prompt + fallback draft
    llmCalls.ts               the per-call usage record (tokens, latency, cache hits)
    ig.ts, policy.ts, rules.ts
  utils/                      crypto, html escaping, signature check, errors
prisma/schema.prisma
prisma/migrations/
scripts/seed.ts               loads the demo data (npm run seed)
scripts/perf/webhookBench.ts
Dockerfile, docker-compose.yml, docker-compose.test.yml
tests/                        unit tests (*.test.ts); tests/integration/ uses real Postgres (*.itest.ts);
                              tests/e2e/ Playwright (demo flows, layout, screenshots)
render.yaml                   Render Blueprint for the public demo
playwright.config.ts
docs/roadmap.md               feature plan
```

## Current Limitations

- One job at a time per server instance keeps each conversation in order; several instances could process two messages from one thread at once
- Live updates reach browsers connected to the same server instance (several instances would need Redis pub/sub or Postgres LISTEN/NOTIFY)
- Knowledge retrieval is lexical (full-text search); a question sharing no words with the answering fact can miss it. Embeddings could slot in behind the `KnowledgeRetriever` interface
- Single operator account (one shared password, no per-user accounts)
- Single Instagram connection per deployment
- Login rate limiting is in-memory (resets on restart, per server instance)
- Designed as a backend MVP for portfolio/demo use

See [`docs/roadmap.md`](docs/roadmap.md) for planned features.
