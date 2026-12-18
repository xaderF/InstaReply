<div align="center">

# InstaReply

**Automated Instagram DM replies for small businesses, drafted by keyword rules or an LLM, with a human in the loop where it counts.**

[![CI](https://github.com/xaderF/InstaReply/actions/workflows/ci.yml/badge.svg)](https://github.com/xaderF/InstaReply/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)
![Fastify](https://img.shields.io/badge/Fastify-000000?logo=fastify&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Tests](https://img.shields.io/badge/tests-300%20passing-brightgreen)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Try it](#try-it-in-2-minutes) · [Screenshots](#screenshots) · [How it works](#how-it-works) · [Engineering highlights](#engineering-highlights) · [Docs](#documentation)

<br>

<img src="docs/screenshots/inbox.png" alt="Approval inbox with a held VIP draft" width="900">

</div>

## Overview

Customer DMs arrive through Meta's signed webhook. Each one gets a reply from a keyword rule or from an LLM that answers only from the business's own facts. Depending on who the customer is, the reply is **sent automatically** or **held in an approval inbox** for a person to check.

I built it as a portfolio project to show backend, LLM-integration and frontend work end to end. It's an MVP, not a production SaaS.

| | |
|---|---|
| **Backend** | Signed webhooks, a durable Postgres job queue, an idempotent worker that never double-replies |
| **LLM integration** | Replies grounded in a knowledge base, with full-text retrieval measured by an eval set (recall@3 97%) |
| **Frontend** | React console with live updates, optimistic edits and keyboard shortcuts |
| **Quality** | 300 tests (unit, integration against real Postgres, component, Playwright E2E), all run in CI |

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/conversation.png" alt="Conversation view"></td>
    <td width="50%"><img src="docs/screenshots/simulate.png" alt="Simulate a DM"></td>
  </tr>
  <tr>
    <td align="center"><b>Conversation view</b><br><sub>Full thread with the held draft and manual replies</sub></td>
    <td align="center"><b>Simulate a DM</b><br><sub>Sends a signed fake DM through the real pipeline</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/knowledge.png" alt="Knowledge base"></td>
    <td width="50%"><img src="docs/screenshots/rules.png" alt="Keyword rules"></td>
  </tr>
  <tr>
    <td align="center"><b>Knowledge base</b><br><sub>The facts the AI is allowed to answer from</sub></td>
    <td align="center"><b>Keyword rules</b><br><sub>Instant replies, reorderable, with a free "try it" tester</sub></td>
  </tr>
</table>

<details>
<summary><b>Analytics dashboard</b> (click to expand)</summary>
<br>
<p align="center"><img src="docs/screenshots/analytics.png" alt="Analytics dashboard" width="800"></p>
<p align="center"><sub>Automation rate, reply-time percentiles, draft sources and AI token usage, all computed in SQL.</sub></p>
</details>

## Try it in 2 minutes

Demo mode needs no Instagram account and no AI key.

```bash
npm install && npm run db:up && npm run prisma:deploy && npm run build
DEMO_MODE=true LLM_PROVIDER=none npm start     # with the secrets from .env.example filled in
```

Open `http://localhost:3000/app`, click **Explore the demo**, then **Simulate a DM**. The simulated message is signed and posted to the real webhook endpoint, so it takes the same path a real DM would: queue → worker → rule or AI → reply policy → inbox → live update in the browser.

Things to try:

1. Send *"How much is the large tote?"* as a new customer. A keyword rule answers, and because new customers auto-send, the reply goes out right away.
2. Send *"I want a refund"* as `@jordan_runs` (a VIP). VIP replies always wait, so it lands in the inbox with the reason and a link to the policy that held it.
3. In the inbox, press `J`/`K` to move between drafts, `E` to edit, and `Cmd/Ctrl+Enter` to send.

To host the demo, [`render.yaml`](render.yaml) is a Render Blueprint that sets up the database and a Docker web service with demo mode on, generated secrets, and a data reset every 6 hours.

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

## Engineering highlights

**Reliable message handling**
- **Webhook ingestion:** HMAC verification (`X-Hub-Signature-256`) on the raw body, and an acknowledgement only once the job is safely stored.
- **Durable Postgres job queue:** jobs claimed with `FOR UPDATE SKIP LOCKED` so several instances can share it, plus exponential backoff, a dead-letter list with one-click retry, abandoned-job recovery and graceful shutdown.
- **Idempotent worker:** processing a message twice, at once or after a crash, never double-replies, and an interrupted run picks up where it stopped. Tested with concurrent runs against real Postgres.
- **Safe sending:** one module sends every reply. It claims a draft atomically, so two clicks can't send twice, and it enforces Meta's 24-hour reply window.

**LLM integration**
- **Reply chain:** segment template → keyword rule → LLM. The LLM answers from the business's knowledge base and holds the reply when the answer isn't there.
- **Retrieval with an eval set:** once the knowledge base outgrows the prompt budget, Postgres full-text search puts the most relevant facts first. Recall@3 is 97%, and the answer reaches the prompt for 100% of eval questions vs 53% without search (`npm run eval:knowledge`).
- **Pluggable providers:** OpenAI or Anthropic behind one interface, with prompt caching and token usage, latency and cost recorded for every call.

**Production concerns**
- **Observability:** request IDs that follow a DM from webhook to background job to reply, and Prometheus metrics at `GET /metrics` (latency, queue depth, auto-sent vs held drafts, AI tokens).
- **Security:** signed httpOnly session cookies, deny-by-default routing, login rate limiting, AES-256-GCM encryption for stored tokens, Meta OAuth with a CSRF-safe `state`, and a strict Content-Security-Policy.
- **Meta token lifecycle:** OAuth tokens are exchanged for long-lived ones and renewed by a scheduled job before they expire.
- **Public-safe demo mode:** one-click sign-in, Instagram sends stubbed out, settings locked, a rate-limited simulator and scheduled data resets.

**Console UX**
- Approval inbox with edit, regenerate and reject, using optimistic updates with rollback.
- Live updates over Server-Sent Events, keyboard shortcuts, and every "held" reason linking to the setting that caused it.
- Analytics in SQL: automation rate, reply-time percentiles, AI spend, and daily buckets that respect the user's time zone.

## Tech stack

| Area | Tools |
|---|---|
| Backend | Node.js, TypeScript, Fastify, Zod (validation, response schemas and OpenAPI docs from one source) |
| Data | PostgreSQL, Prisma |
| Frontend | React 19, Vite, TanStack Query, CSS modules |
| Integrations | OpenAI and Anthropic APIs, Meta Graph API |
| Testing & CI | node:test, Vitest + Testing Library, Playwright, GitHub Actions, Docker |

## Testing

| Suite | Result | What it covers |
|---|---|---|
| Server unit tests | 118 / 118 | Webhook, auth, drafting, rules, policies, signature checks, encryption, LLM providers |
| Console tests | 71 / 71 | Components and pages (Vitest + Testing Library) |
| Integration tests | 101 / 101 | Against real Postgres: concurrent sends of one draft (exactly one goes out), duplicate processing after a crash, two workers sharing the queue, retries and dead-lettering, token renewal, the retrieval eval, live SSE, time-zone edge cases in analytics |
| End-to-end tests | 10 / 10 | Playwright on desktop and phone: auto-sent and held DMs, editing and sending, keyboard shortcuts, demo lockdown, no layout overflow or console errors |

Type-checking, linting, formatting and the production build all pass too, and CI runs everything on every push and pull request. *(Last verified December 14, 2026.)*

## Documentation

| Doc | What's in it |
|---|---|
| [Setup, testing and deployment](docs/setup.md) | Environment variables, local and Docker setup, running the tests, real Meta webhooks, deploying, npm scripts |
| [API reference](docs/api.md) | Every endpoint. Interactive OpenAPI docs are also served at `/docs` |
| [Repo layout](docs/repo-layout.md) | What lives where in the server and console |
| [Roadmap](docs/roadmap.md) | The feature plan and the design decisions behind it |

## Known limitations

- Live updates and per-thread ordering assume a single server instance. Scaling out would need Postgres LISTEN/NOTIFY (or Redis) and per-thread locking.
- Retrieval is lexical, so a question that shares no words with the answering fact can miss it. Embeddings could slot in behind the `KnowledgeRetriever` interface.
- One operator account and one Instagram connection per deployment. Login rate limiting is in-memory.

## License

[MIT](LICENSE)
