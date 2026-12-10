# Milestone 1 plan: foundations, new frontend, approval inbox

This turns the first part of [`roadmap.md`](roadmap.md) (section 0, the frontend note, and feature 1) into steps you can build and merge one at a time. Each step leaves the app working and tested.

**Status (December 9, 2026):** steps 1–8 are done. Differences from the plan below:
- **Testing:** the worker and sender are tested against real Postgres (`tests/integration/`) instead of mocks.
- **Dependencies:** `openai` was upgraded from v4 to v7, because v4 doesn't support Zod 4.
- **Frontend:** step 6 got a new design instead of the old CSS, and the old console was removed right away instead of being kept at `/app-legacy`. Restyle through `apps/web/src/styles/tokens.css`. The router is react-router 7, because v8 needs Node 22.22+.
- **OAuth notices** now land on `/app/connection` instead of `/app`.

**End result:** every reply the system drafts lands in an inbox where you can send it, edit and send it, regenerate it, or reject it. The console is a Vite + React + TypeScript app that shares its API types with the server.

## Order and dependencies

```text
Backend                                   Frontend
1. Zod 4 + validation + error shape       6. Vite app, same features as today
2. Integration tests on real Postgres          (can start any time, in parallel)
3. ReplyDraft table + backfill                       │
4. replySender (one send path)                       │
5. Worker drafts + inbox endpoints ──────────► 7. Inbox screen
                                           8. Cleanup (after 7 ships)
```

Steps 1 to 5 go in order. Step 6 only depends on the current API, so it can happen alongside them. Step 7 needs 5 and 6.

---

## Step 1. Zod 4, route validation, one error shape

**Why first:** every later step adds endpoints. Doing validation and errors once now means none of them hand-check bodies.

**Dependencies**
- Upgrade `zod` 3 → 4. `fastify-type-provider-zod` (v7) needs `zod >= 4.1.5`.
- Add `fastify-type-provider-zod`.
- What breaks in our code: `env.ts` uses `z.ZodIssueCode.custom`. In Zod 4 that is `code: "custom"`. `llmAnthropic.ts` already imports `zod/v4`; switch it to plain `zod`. `types/llm.ts` should work as is. Run typecheck and tests after the bump, before anything else.

**New files**
- `apps/server/src/http/errors.ts`
  - `AppError` with `code` and `statusCode`.
  - Subclasses: `NotFoundError` (404), `ConflictError` (409), `WindowClosedError` (422), `ValidationError` (400).
- `apps/server/src/http/errorHandler.ts`: `app.setErrorHandler` mapping to one response shape:
  ```json
  { "error": { "code": "conflict", "message": "Draft already handled" } }
  ```
  - Zod validation failures → 400 `validation_failed`, with field details.
  - Unknown errors → 500 `internal`. Log the real error, never send the stack.
- `apps/server/src/http/schemas.ts`: Zod schemas for request bodies and responses, with `export type` for each. **The web app imports these types** (step 6), so the frontend and backend can't drift apart.

**Change**
- `index.ts`: `setValidatorCompiler` / `setSerializerCompiler`, register the error handler.
- `routes/api.ts`: give each route `schema: { body, response }` and delete the manual `trim()` / `if (!x)` checks. Response schemas also strip fields you didn't list, which is a second guard against leaking `accessToken`.
- `public/reactConsole.js`: read `error.message` from the new shape. One place: `requestJSON`.

**Tests**
- Each route: a bad body gives 400 `validation_failed`; a thrown `NotFoundError` gives 404 in the shape above.
- The existing `api.test.ts` cases still pass, with the 400 assertions updated to the new shape.

**Optional extra:** `@fastify/swagger` + `@fastify/swagger-ui` turn the same schemas into live API docs at `/docs`. It's a small addition and recruiters like a browsable API.

**Done when:** no route reads `request.body` without a schema, and every error response has the same shape.

---

## Step 2. Integration tests on a real Postgres

**Why now:** steps 3 and 4 depend on things mocks can't prove: a data migration, and two concurrent requests where only one may win.

- `docker-compose.test.yml`: Postgres on port 55433, with `tmpfs` storage so it's fast and throwaway.
- Name integration tests `tests/integration/**/*.itest.ts`. The unit glob (`*.test.ts`) skips them, so `npm test` stays fast and needs no database.
- `tests/integration/setup.ts`:
  - requires `TEST_DATABASE_URL` and refuses anything not on localhost or 127.0.0.1;
  - runs `prisma migrate reset --force --skip-seed` once;
  - truncates all tables between tests.
- Scripts:
  - `test:integration`: `tsx --test 'tests/integration/**/*.itest.ts'`
  - `db:test:up`: `docker compose -f docker-compose.test.yml up -d`
- CI: a second job with a `postgres:16` service container that runs `test:integration`.
- First test, to prove the setup works: run `seedDemoData` against the real database and check the counts.

**Done when:** `npm run db:test:up && npm run test:integration` passes locally and in CI.

---

## Step 3. `ReplyDraft` table and backfill

Use the model from roadmap 0a, with two changes:

- **Add `SUPERSEDED` to `DraftStatus`.** When a new customer message arrives in a thread that already has a pending draft, the old draft is out of date (feature 2 will draft from the whole conversation), so mark it `SUPERSEDED`.
  - This also keeps the 24-hour rule simple. The pending draft is always for the newest customer message, so `expiresAt = message.receivedAt + 24h`.
- **Add `MANUAL` to `DraftSource`,** for replies typed from scratch in the console (step 5), so every outbound reply goes through a draft.
- **`Message` gets `draft ReplyDraft?`** (the other side of the one-to-one relation), so `include: { draft: true }` works.

**Migration `2_reply_drafts`** (create it with `prisma migrate dev --create-only`, then add the backfill SQL by hand):

```sql
INSERT INTO "ReplyDraft" (id, "messageId", "threadId", text, source, intent, confidence, status, "createdAt", "updatedAt")
SELECT 'bf_' || m.id, m.id, m."threadId", m."suggestedReply", 'LLM'::"DraftSource", COALESCE(m.intent, 'unknown'),
       COALESCE(m.confidence, 0),
       CASE WHEN EXISTS (SELECT 1 FROM "Message" o WHERE o."threadId" = m."threadId"
                         AND o.direction = 'OUT' AND o."receivedAt" > m."receivedAt")
            THEN 'SENT'::"DraftStatus" ELSE 'EXPIRED'::"DraftStatus" END,
       m."receivedAt", now()
FROM "Message" m
WHERE m.direction = 'IN' AND m."suggestedReply" IS NOT NULL;
```

- Old drafts are either already answered or past Meta's 24-hour window, so none come back as `PENDING`. That's the safe choice: nothing old shows up in the inbox to be sent by mistake.
- `source` isn't recorded today, so backfilled rows say `LLM`. Fine for history.
- Keep `Message.suggestedReply` and `needsHumanApproval` for now; step 8 drops them.

**Update `scripts/seed.ts`** to create `ReplyDraft` rows: Jordan (VIP) and Sam's second message become `PENDING` with hold reasons, Maya and Alex `AUTO_SENT`, Chris `FAILED`. Then the inbox has something to show on day one.

**Tests (integration):** run the migration on a database seeded the old way and check every inbound message with a suggestion now has exactly one draft with the right status.

**Done when:** `prisma migrate deploy` on a copy of your real database gives the expected draft counts.

---

## Step 4. `services/replySender.ts`: one way to send

This replaces the two copies of "send → create outbound `Message` → write `DeliveryLog`" (the worker and `POST /api/app/send`).

```ts
export async function sendDraft(
  deps: { prisma: PrismaClient; ig: IgService; env: Env; logger: FastifyBaseLogger },
  draftId: string,
  opts: { mode: "auto" | "manual"; text?: string; now?: Date }
): Promise<{ draft: ReplyDraft; outboundMessageId: string }>
```

1. **Claim it.** A single conditional update, so two tabs, a double click or a retry can't send twice:
   ```ts
   const claimed = await prisma.replyDraft.updateMany({
     where: { id: draftId, status: { in: ["PENDING", "FAILED"] } },
     data: { status: "SENDING", finalText: opts.text ?? null }
   });
   if (claimed.count === 0) throw new ConflictError("Draft already handled");
   ```
   `FAILED` is claimable too, so failed sends can be retried from the inbox.
2. **Check the 24-hour window** (manual sends only; auto sends happen within seconds). If it has passed, set `EXPIRED` and throw `WindowClosedError` (422).
3. **Send** with `ig.sendMessage(senderIgId, finalText ?? text)`.
4. **On success, in one transaction:** create the outbound `Message`, write a `DeliveryLog` `SENT`, and set the draft to `SENT` or `AUTO_SENT` with `sentMessageId` and `decidedAt`.
5. **On failure:** set the draft to `FAILED`, write a `DeliveryLog` `ERROR`, and rethrow.

**Stuck sends:** if the process dies between steps 1 and 4, the draft stays `SENDING` forever. On startup, move `SENDING` drafts older than 5 minutes to `FAILED` so they show up for retry. Write this in `services/replySender.ts` as `recoverStuckSends()` and call it from `index.ts` next to `encryptLegacyTokens`.

**Tests**
- Unit (mocks): success, IG failure → `FAILED`, edited text is what gets sent, expired → 422.
- **Integration (the important one):** fire two `sendDraft` calls for the same draft at the same time with `Promise.all`. Exactly one calls `ig.sendMessage`; the other gets `ConflictError`.

This claim pattern is worth being able to explain in an interview: it's why a durable queue with retries (on your "backend depth" list) won't double-send.

**Done when:** nothing outside `replySender.ts` calls `ig.sendMessage`.

---

## Step 5. Worker writes drafts; inbox endpoints

### Worker (`routes/webhook.ts`)

After the draft text is generated:

1. Mark older `PENDING` drafts in the same thread `SUPERSEDED`.
2. Create a `ReplyDraft`: `source` is `TEMPLATE`, `RULE` or `LLM` (the worker already knows which branch produced it).
3. Decide, replacing the `createSkipLog` strings:

| Current branch | Draft result |
|---|---|
| `!policy.autoSend` | `PENDING`, `holdReason: POLICY_NO_AUTOSEND` |
| `policy.requireHumanApproval` | `PENDING`, `POLICY_NEEDS_APPROVAL` |
| `confidence < 0.6` | `PENDING`, `LOW_CONFIDENCE` |
| model set `needs_human_approval` | `PENDING`, `MODEL_FLAGGED` |
| otherwise | `sendDraft(id, { mode: "auto" })` → `AUTO_SENT` (or `FAILED`) |

Empty messages and echoes still get no draft, same as today.

### Endpoints (`routes/drafts.ts`)

| Method | Path | Request | Response |
|---|---|---|---|
| `GET` | `/api/drafts` | `?status=PENDING&limit=25&cursor=…` | `{ items: DraftView[], nextCursor: string \| null }` |
| `GET` | `/api/drafts/counts` | | `{ pending: number, failed: number }` |
| `POST` | `/api/drafts/:id/approve` | `{ text?: string }` (max 1000 chars, Instagram's limit) | `DraftView`; 409 if handled, 422 if expired |
| `POST` | `/api/drafts/:id/reject` | `{ reason?: string }` | `DraftView`; 409 if not `PENDING`/`FAILED` |
| `POST` | `/api/drafts/:id/regenerate` | | `DraftView` with new text; still `PENDING` |
| `GET` | `/api/threads/:id/messages` | `?limit=50` | `{ items: MessageView[] }`, oldest first |

```ts
type DraftView = {
  id: string;
  status: DraftStatus;
  text: string;
  finalText: string | null;
  source: "TEMPLATE" | "RULE" | "LLM";
  intent: string;
  confidence: number;
  holdReason: HoldReason | null;
  createdAt: string;
  expiresAt: string;            // message.receivedAt + 24h
  threadId: string;
  customer: { igId: string; segment: ContactSegment };
  message: { id: string; text: string; receivedAt: string };
};
```

- **Cursor pagination:** order by `(createdAt desc, id desc)`. The cursor is base64 of `createdAt|id`, and the next page is `WHERE (createdAt, id) < (cursorCreatedAt, cursorId)`.
  - Use `findMany` with `cursor` + `skip: 1` from Prisma, or a raw tuple comparison.
  - Test it with two drafts that have the same `createdAt`: that's the case offset pagination gets wrong.
- **Expiry:** `GET /api/drafts?status=PENDING` first runs one `updateMany` that turns pending drafts older than 24 hours into `EXPIRED`. That's cheap with the `(status, createdAt)` index, and no scheduler is needed yet.
- **Regenerate:** factor the worker's "template → rules → LLM" choice into `services/drafting.ts` so the worker and this endpoint share it. Feature 2 then only has to change this one file.
- `POST /api/app/send` becomes a thin wrapper: create a `MANUAL` draft, then `sendDraft`. Or delete it once the old console is gone (step 8).

**Tests:** the policy table above, one test per row; approve twice gives one send and a 409; edited text is stored as `finalText`; pagination returns no duplicates or gaps; the superseding rule.

**Done when:** a webhook for a VIP contact creates a pending draft, and `curl -X POST /api/drafts/:id/approve` sends it.

---

## Step 6. Vite + React + TypeScript console, same features as today

The goal is parity: move the five existing tabs over without new features or a redesign. You've said you'll do the UI work later, so this step is about structure, and the styling is just the current CSS, unchanged.

### Layout

```text
apps/web/
  package.json            react, react-dom, react-router, @tanstack/react-query
  vite.config.ts          base "/app/", dev proxy for /api /login /logout /oauth → :3000
  tsconfig.json           path alias @server/* → ../server/src/* (types only)
  index.html
  src/
    main.tsx              QueryClientProvider + RouterProvider
    api/
      client.ts           fetch wrapper: 401 → /login?next=…, error shape → ApiError
      queries.ts          useConsoleState, useUpdatePolicy, useSetSegment, …
    routes/
      Layout.tsx          header, tab nav (NavLink), notice banner, sign out
      Overview.tsx  Messages.tsx  Contacts.tsx  Account.tsx  Settings.tsx
    components/           SegmentBadge, StatusPill, Notice, Table helpers
    styles.css            the current CSS, moved over as is
```

- **Workspaces:** add `"workspaces": ["apps/web"]` to the root `package.json`. The server stays where it is, so nothing in the backend moves.
- **Shared types:** `import type { DraftView } from "@server/http/schemas"`. Type-only imports disappear from the bundle, so no server code reaches the browser.
- **Tabs become routes:** `/app/overview`, `/app/messages` and so on. Links and the back button work, and `localStorage` no longer needs to remember the tab.

### Development

Run `npm run dev` (server, :3000) and `npm run web:dev` (Vite, :5173) together. Open `http://localhost:5173/app/`. The proxy makes `/api` and `/login` same-origin, so the session cookie works unchanged.

### Production

- `@fastify/static` serves `apps/web/dist` under `/app/`, with an SPA fallback: any `GET /app/*` that isn't a file returns `index.html`. The login check already covers `/app`.
- `npm run build` builds both apps. The Dockerfile copies `apps/web/dist`, and `scripts/copy-assets.mjs` goes away.
- CI: typecheck, lint and build `apps/web` too.

### Tests

Vitest + Testing Library:
- the API client redirects on 401 and turns the error shape into `ApiError`;
- one smoke test per route that renders with mocked data.

**Done when:** everything the old console does works in the new one. Keep `reactConsole.js` reachable at `/app-legacy` until then, so you can compare side by side.

---

## Step 7. Inbox screen

New default route `/app/inbox`, with a pending-count badge on the tab (`/api/drafts/counts`, polled every 15 seconds until live updates arrive in roadmap feature 5).

**Draft card:**
- Customer ID + segment badge, their message, and how long ago it arrived.
- An editable textarea pre-filled with the draft, with a character count (Instagram's limit is 1000).
- Chips for source, intent and confidence (shown as a percentage).
- The hold reason in plain English:

  | `holdReason` | Shown as |
  |---|---|
  | `POLICY_NO_AUTOSEND` | "Auto-send is off for {segment} contacts" |
  | `POLICY_NEEDS_APPROVAL` | "{segment} contacts need approval" |
  | `LOW_CONFIDENCE` | "Low confidence ({n}%)" |
  | `MODEL_FLAGGED` | "The model asked for a human to check this" |

- A countdown to `expiresAt` ("expires in 3h"). It turns amber under 2 hours, and Send is disabled once it expires.
- Buttons: **Send** (sends the edited text if changed), **Reject**, **Regenerate**.
- "Show conversation" expands the thread (`/api/threads/:id/messages`), fetched only when opened.

**Behaviour (TanStack Query):**
- **Send/Reject are optimistic:** `onMutate` removes the card from the cached list and lowers the badge count. `onError` puts it back with the error, except on 409 (someone else handled it), where it stays removed with a quiet "Already handled" notice. `onSettled` refetches the list and counts.
- **Regenerate** isn't optimistic: show a spinner on the card and replace the text when it returns. Warn before replacing text you've edited.
- **Filters:** Pending (default) / Failed / All, using `?status=`. Failed cards have a **Retry** button (the same approve call).
- **Empty state:** "You're all caught up."
- "Load more" at the bottom, using `nextCursor`.

**Tests:**
- the hold-reason text for each reason;
- an optimistic send that fails puts the card back;
- a 409 leaves it removed;
- the countdown disables Send after expiry (with fake timers).

**Done when:** with `npm run seed` data, you can clear the inbox from the browser, and the drafts table shows the right statuses afterwards.

---

## Step 8. Cleanup

- Delete `public/reactConsole.js`, `routes/console.ts`, `/app-legacy` and `scripts/copy-assets.mjs`.
- Shrink `/api/app/state` to connection status + policies. The inbox and contacts now have their own endpoints, so drop its `messages` / `accountSummaries`. Give contacts their own `GET /api/contacts` (cursor pagination) at the same time.
- Migration `3_drop_message_draft_columns`: drop `Message.suggestedReply` and `Message.needsHumanApproval`, and remove their last readers first.
- Update the README (screens, endpoints, layout) and tick off roadmap 0 and 1.

---

## If you want to build parts yourself

These are the most useful steps to have written by hand, because they're the ones an interviewer is most likely to ask about:

- **Step 4's claim + the concurrent integration test.** It's short, and you can explain exactly why it's correct.
- **Step 5's cursor pagination**, including the same-timestamp test.
- **Step 7's optimistic update and rollback.**

The rest (Zod 4 migration, Vite setup, porting tabs) is mostly mechanical, and I can do it quickly if you'd rather spend your time on the parts above.
