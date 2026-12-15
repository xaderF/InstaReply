# InstaReply Resume Project Notes

## Project Summary
InstaReply is an Instagram DM assistant for small businesses. It receives Meta webhook events, verifies their signatures, stores each message as a durable background job, drafts a reply (segment template, then keyword rules, then an LLM grounded in the business's own facts), and either sends it automatically or holds it in an approval inbox, depending on the customer's segment. A React console covers the inbox, conversations, knowledge base, rules, policies, analytics and background-job health. A public demo mode lets anyone try it without an Instagram account.

## Tech Stack Used
- Language/runtime: TypeScript + Node.js (`package.json`)
- Backend framework: Fastify (`package.json`, `apps/server/src/index.ts`)
- Request parsing: `@fastify/formbody`, `fastify-raw-body` for signature-safe raw payload access (`apps/server/src/index.ts`)
- Database + ORM: PostgreSQL + Prisma (`prisma/schema.prisma`)
- Validation/config: Zod + dotenv (`apps/server/src/config/env.ts`, `apps/server/src/types/llm.ts`)
- AI integration: OpenAI Chat Completions with structured JSON outputs (`apps/server/src/services/llm.ts`)
- External API integration: Meta Graph API for Instagram outbound messaging (`apps/server/src/services/ig.ts`)
- Dev tooling: `tsx`, TypeScript compiler, Prisma CLI (`package.json`)

## Core Architecture You Implemented
- Secure webhook ingestion with HMAC SHA-256 verification (`apps/server/src/utils/verifySignature.ts`, `apps/server/src/routes/webhook.ts`)
- Durable Postgres job queue: `FOR UPDATE SKIP LOCKED` claims (safe across instances), exponential-backoff retries, a dead-letter state with a retry button in the console, recovery of jobs abandoned by a crashed process, dedupe keys so Meta's redeliveries don't double-enqueue, graceful shutdown. The webhook acknowledges only once the job is stored, and answers 503 otherwise so Meta retries (`apps/server/src/queue/postgresQueue.ts`, `apps/server/src/routes/webhook.ts`)
- Idempotent, resumable worker: re-running a message (concurrently or after a crash) never double-replies. It resumes a message saved but never drafted, finishes an auto-send that was interrupted, writes drafts in a transaction, and treats unique-constraint races as duplicates. Concurrent-run integration tests found and fixed two real races (`apps/server/src/routes/webhook.ts`, `tests/integration/webhookWorker.itest.ts`)
- Meta token lifecycle: OAuth tokens swapped for long-lived ones; a scheduled job (deduplicated across instances) renews them a week before expiry, retries via the queue, and marks the connection for reconnecting if the token actually expires (`apps/server/src/services/tokenRefresh.ts`)
- Knowledge retrieval: when the business's facts outgrow the prompt budget, Postgres full-text search (GIN expression index, OR-ed stemmed terms, `ts_rank_cd`) puts the most relevant facts first; small knowledge bases skip search so the prompt stays cacheable. Measured with a labelled eval set (`apps/server/src/services/knowledgeSearch.ts`, `tests/eval/knowledgeEvalSet.ts`, `npm run eval:knowledge`)
- Conversations view with manual replies inside Meta's 24-hour window, keyset-paginated thread summaries computed in one SQL query (`apps/server/src/services/conversations.ts`)
- Public demo mode: one-click sign-in, a "Simulate a DM" button that signs a real webhook payload and sends it through the full pipeline, outbound sends stubbed, account settings locked, rate limiting, scheduled data resets, and a Render Blueprint (`apps/server/src/demo/`, `render.yaml`)
- Contact segmentation and policy-driven automation (FRIEND/KNOWN/STRANGER/VIP) (`apps/server/src/services/policy.ts`)
- Hybrid response generation strategy:
  - deterministic keyword rules first (`apps/server/src/services/rules.ts`)
  - LLM fallback with schema validation (`apps/server/src/services/llm.ts`)
- Guardrails for safety and operational control (empty/self messages, confidence threshold, approval gating) (`apps/server/src/routes/webhook.ts`)
- React 19 + TanStack Query console: approval inbox with optimistic updates and rollback, keyboard shortcuts (J/K/E, Cmd+Enter), live updates over SSE, hold reasons that link to the setting that caused them, setup checklist, analytics (`apps/web/src/features/`)
- Meta webhook subscription handshake (`hub.challenge`) with constant-time verify-token check (`apps/server/src/routes/webhook.ts`)
- Password login with HMAC-signed, httpOnly, SameSite session cookies; deny-by-default route guard; login rate limiting; open-redirect-safe `next` (`apps/server/src/plugins/auth.ts`)
- AES-256-GCM encryption at rest for Instagram access tokens, with automatic upgrade of legacy plaintext rows (`apps/server/src/utils/crypto.ts`, `apps/server/src/services/connection.ts`)
- OAuth `state` parameter bound to a signed cookie to prevent login CSRF (`apps/server/src/routes/oauth.ts`)
- Pluggable LLM providers (OpenAI or Anthropic) behind one `LlmService` interface, sharing a prompt and failure fallback (`apps/server/src/services/llm.ts`, `apps/server/src/services/llmAnthropic.ts`)
- Delivery logging with status + latency fields for observability (`prisma/schema.prisma`, `apps/server/src/services/ig.ts`)

## Testing
As of December 14, 2026: 111 server unit tests, 71 console component tests, 100 integration tests against real Postgres, and 10 Playwright end-to-end tests (desktop and phone) against the built app in demo mode. All run in GitHub Actions on every push.

## Knowledge Retrieval Eval (December 14, 2026)
36 facts for a leather-goods shop, 32 customer questions each labelled with the answering fact (`npm run eval:knowledge`):
- recall@1 88%, recall@3 97%, recall@5 100%, MRR 0.92
- With a prompt budget that fits 14 of the 36 facts, the answering fact reaches the prompt for 100% of questions with search vs 53% without
- Caveat: the questions were written for the eval and search is lexical, so paraphrases that share no words with a fact would miss. That's the case for adding embeddings behind the same interface

## Performance Test Cases Added
Note: these numbers predate the durable queue and measure the in-memory driver (`QUEUE_DRIVER=memory`). With the default Postgres queue, each acknowledgement also includes one INSERT; re-run the benchmark before quoting ACK latency for the durable path.

- Benchmark script: `scripts/perf/webhookBench.ts`
- NPM scripts:
  - `npm run perf:webhook`
  - `npm run perf:webhook:resume`
- Output report: `docs/perf/latest-webhook-bench.json`

### Benchmark Scenarios
1. `baseline`: 500 requests, concurrency 25
2. `burst`: 2000 requests, concurrency 100
3. `queue_stress`: 1000 requests, concurrency 50, simulated worker delay 3 ms/job

## Raw Metrics (Generated February 21, 2026)
Source: `docs/perf/latest-webhook-bench.json`

1. Baseline
- Success rate: 100%
- p50 ACK latency: 4.52 ms
- p95 ACK latency: 33.55 ms
- p99 ACK latency: 58.00 ms
- ACK throughput: 2,993 req/s

2. Burst
- Success rate: 100%
- p50 ACK latency: 6.79 ms
- p95 ACK latency: 72.60 ms
- p99 ACK latency: 261.56 ms
- ACK throughput: 5,872 req/s

3. Queue Stress
- Success rate: 100%
- p50 ACK latency: 4.32 ms
- p95 ACK latency: 24.59 ms
- p99 ACK latency: 72.63 ms
- ACK throughput: 6,915 req/s
- Queue drain after dispatch: 3,289.81 ms (shows webhook ACK remains fast even with slower background workers)

## Resume Bullet Ideas (Metric-Backed)
- Built a durable Postgres job queue (SKIP LOCKED claims, exponential-backoff retries, dead-letter view, crash recovery) and an idempotent webhook worker; concurrency tests against real Postgres caught and fixed two race conditions that could have double-processed messages.
- Added full-text retrieval over a business knowledge base and an eval set to measure it: recall@3 97%, and answer coverage in an over-budget prompt rose from 53% to 100%.
- Shipped a public demo mode (one-click sign-in, simulated DMs through the real signed-webhook pipeline, scheduled resets) with Playwright end-to-end tests on desktop and phone in CI.
- Built an Instagram DM auto-response backend with Fastify, Prisma, PostgreSQL, and OpenAI, including secure webhook verification and policy-based automation controls.
- Designed an async queue-based webhook pipeline that maintained 100% ACK success in load tests, with p50 latency of 4.5-6.8 ms across 500-2000 request scenarios.
- Scaled webhook intake to 5.9k req/s under burst traffic (2,000 requests @ 100 concurrency) while preserving idempotent processing and delivery observability.
- Implemented rule-first intent handling with LLM fallback and schema validation, plus guardrails for confidence, human approval, and segment-specific policies.
- Added operational admin tooling for contact segmentation, policy tuning, and manual message dispatch to support safe human-in-the-loop workflows.
