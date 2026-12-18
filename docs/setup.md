# Setup, testing and deployment

[← Back to README](../README.md)

- [Prerequisites](#prerequisites)
- [Environment variables](#environment-variables)
- [Local setup](#local-setup)
- [How to test locally](#how-to-test-locally)
- [Running against real Meta webhooks](#running-against-real-meta-webhooks)
- [Deploy](#deploy)
- [NPM scripts](#npm-scripts)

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

For the public demo, use the Render Blueprint in [`render.yaml`](../render.yaml) (see [Try it](../README.md#try-it)).

For a real account, the `Dockerfile` builds a production image (multi-stage, runs as a non-root user). On start it applies pending migrations, then starts the server. It runs on any host that takes a Docker image, such as Render, Fly.io or Railway:

1. Create a Postgres database on the host and set `DATABASE_URL`.
2. Set the other environment variables from the [table above](#environment-variables). Generate fresh `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY` values for production rather than reusing local ones.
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
