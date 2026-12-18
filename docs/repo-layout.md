# Repo layout

[← Back to README](../README.md)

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
