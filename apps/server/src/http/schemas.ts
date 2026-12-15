/**
 * Request and response shapes for the JSON API. Routes validate against these, and the web
 * console imports the exported types, so both sides agree on the contract.
 *
 * Response schemas also act as an allowlist: fields not listed here are dropped before the
 * response is sent.
 */
import {
  ConnectionStatus,
  ContactSegment,
  DraftSource,
  DraftStatus,
  HoldReason,
  KnowledgeCategory,
  MessageDirection,
  RuleMatchMode
} from "@prisma/client";
import { z } from "zod";

const trimmed = () => z.string().trim();
const required = (name: string) => trimmed().min(1, `${name} is required`);
const isoDate = z.string();

// ---- shared ----

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional()
  })
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const contactSegmentSchema = z.enum(ContactSegment);

/** Instagram rejects messages longer than 1000 characters. */
export const replyTextSchema = required("Reply text").max(
  1000,
  "Replies are limited to 1000 characters"
);

// ---- views ----

export const connectionViewSchema = z.object({
  id: z.string(),
  status: z.enum(ConnectionStatus),
  pageId: z.string().nullable(),
  pageName: z.string().nullable(),
  igBusinessAccountId: z.string().nullable(),
  tokenType: z.string().nullable(),
  scope: z.string().nullable(),
  lastError: z.string().nullable(),
  connectedAt: isoDate.nullable(),
  /** When the access token stops working; null when unknown (e.g. pasted manually). */
  tokenExpiresAt: isoDate.nullable(),
  updatedAt: isoDate,
  hasAccessToken: z.boolean()
});
export type ConnectionView = z.infer<typeof connectionViewSchema>;

export const policyViewSchema = z.object({
  segment: contactSegmentSchema,
  autoSend: z.boolean(),
  requireHumanApproval: z.boolean(),
  template: z.string().nullable()
});
export type PolicyView = z.infer<typeof policyViewSchema>;

export const contactViewSchema = z.object({
  senderIgId: z.string(),
  segment: contactSegmentSchema,
  /** From the customer's Instagram profile; null until looked up (or if the lookup failed). */
  username: z.string().nullable(),
  name: z.string().nullable(),
  profilePicUrl: z.string().nullable()
});
export type ContactView = z.infer<typeof contactViewSchema>;

export const segmentCountsSchema = z.object({
  FRIEND: z.number(),
  KNOWN: z.number(),
  STRANGER: z.number(),
  VIP: z.number()
});

export const consoleStateSchema = z.object({
  connection: connectionViewSchema,
  policies: z.array(policyViewSchema),
  /** Totals computed in SQL over every row (not a recent sample). */
  stats: z.object({
    /** Distinct people who have messaged the account. */
    customers: z.number(),
    /** Contacts per segment. */
    segmentCounts: segmentCountsSchema,
    knowledgeEntries: z.number(),
    messages: z.number()
  }),
  oauth: z.object({
    ready: z.boolean(),
    startUrl: z.string(),
    configuredRedirect: z.string().nullable()
  }),
  demo: z.object({
    /** A public demo: Instagram sends are simulated and account settings are locked. */
    enabled: z.boolean(),
    /** "Simulate a DM" is available (demo mode, or any non-production server). */
    simulator: z.boolean(),
    /** Hours between demo data reloads; 0 = never. */
    resetHours: z.number()
  })
});
export type ConsoleStateView = z.infer<typeof consoleStateSchema>;

// ---- /api/app requests and responses ----

export const manualConnectionBodySchema = z.object({
  accessToken: required("accessToken"),
  igBusinessAccountId: required("igBusinessAccountId"),
  pageId: trimmed().optional(),
  pageName: trimmed().optional()
});

export const connectionResponseSchema = z.object({
  ok: z.literal(true),
  connection: connectionViewSchema
});

export const contactSegmentBodySchema = z.object({
  senderIgId: required("senderIgId"),
  segment: contactSegmentSchema
});

export const contactResponseSchema = z.object({ ok: z.literal(true), contact: contactViewSchema });

export const policyBodySchema = z.object({
  segment: contactSegmentSchema,
  autoSend: z.boolean().default(false),
  requireHumanApproval: z.boolean().default(false),
  template: trimmed()
    .max(1000)
    .optional()
    .transform((value) => (value ? value : null))
});

export const policyResponseSchema = z.object({ ok: z.literal(true), policy: policyViewSchema });

export const sendBodySchema = z.object({
  messageId: required("messageId"),
  reply: replyTextSchema
});

export const sendResponseSchema = z.object({
  ok: z.literal(true),
  draftId: z.string(),
  outboundMessageId: z.string()
});

// ---- /api/contacts and /api/conversations ----

const listLimit = (fallback: number) => z.coerce.number().int().min(1).max(100).default(fallback);

export const contactListQuerySchema = z.object({
  search: trimmed().max(100).optional(),
  segment: contactSegmentSchema.optional(),
  limit: listLimit(50),
  cursor: z.string().min(1).optional()
});
export type ContactListQuery = z.infer<typeof contactListQuerySchema>;

export const contactListItemSchema = contactViewSchema.extend({
  /** The contact's most recent conversation, if they've messaged. */
  threadId: z.string().nullable(),
  lastMessageAt: isoDate.nullable()
});
export type ContactListItem = z.infer<typeof contactListItemSchema>;

export const contactListResponseSchema = z.object({
  items: z.array(contactListItemSchema),
  /** How many contacts match the filters, across every page. */
  total: z.number(),
  nextCursor: z.string().nullable()
});
export type ContactListResponse = z.infer<typeof contactListResponseSchema>;

export const conversationListQuerySchema = z.object({
  search: trimmed().max(100).optional(),
  limit: listLimit(30),
  cursor: z.string().min(1).optional()
});
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>;

export const conversationSummarySchema = z.object({
  threadId: z.string(),
  customer: contactViewSchema,
  lastMessage: z.object({
    text: z.string(),
    direction: z.enum(MessageDirection),
    at: isoDate
  }),
  inboundCount: z.number(),
  lastInboundAt: isoDate,
  /** The last reply sent automatically (not manual sends or messages typed in Instagram). */
  lastAutoReplyAt: isoDate.nullable(),
  /** Drafts in this thread waiting for a person (pending or failed). */
  needsReview: z.number()
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const conversationReplyBodySchema = z.object({ text: replyTextSchema });

export const conversationReplyResponseSchema = z.object({
  ok: z.literal(true),
  outboundMessageId: z.string(),
  /** The draft this reply answered, when it sent (or replaced) one. */
  draftId: z.string().nullable()
});

export const conversationListResponseSchema = z.object({
  items: z.array(conversationSummarySchema),
  nextCursor: z.string().nullable()
});
export type ConversationListResponse = z.infer<typeof conversationListResponseSchema>;

// ---- /api/drafts and /api/threads ----

export const draftStatusSchema = z.enum(DraftStatus);

export const draftViewSchema = z.object({
  id: z.string(),
  status: draftStatusSchema,
  text: z.string(),
  finalText: z.string().nullable(),
  source: z.enum(DraftSource),
  intent: z.string(),
  confidence: z.number(),
  holdReason: z.enum(HoldReason).nullable(),
  rejectReason: z.string().nullable(),
  createdAt: isoDate,
  decidedAt: isoDate.nullable(),
  /** When Meta's 24-hour reply window for this message closes. */
  expiresAt: isoDate,
  threadId: z.string(),
  /** The keyword rule that produced the draft, when source = RULE. */
  rule: z.object({ id: z.string(), name: z.string() }).nullable(),
  customer: z.object({
    igId: z.string(),
    segment: contactSegmentSchema,
    username: z.string().nullable(),
    profilePicUrl: z.string().nullable()
  }),
  message: z.object({ id: z.string(), text: z.string(), receivedAt: isoDate })
});
export type DraftView = z.infer<typeof draftViewSchema>;

export const draftListQuerySchema = z.object({
  /** Omit for every status. */
  status: draftStatusSchema.optional(),
  /** Only drafts in this conversation. */
  threadId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).optional()
});
export type DraftListQuery = z.infer<typeof draftListQuerySchema>;

export const draftListResponseSchema = z.object({
  items: z.array(draftViewSchema),
  /** Pass as `cursor` to get the next page; null on the last page. */
  nextCursor: z.string().nullable()
});
export type DraftListResponse = z.infer<typeof draftListResponseSchema>;

export const draftCountsSchema = z.object({ pending: z.number(), failed: z.number() });
export type DraftCounts = z.infer<typeof draftCountsSchema>;

export const draftIdParamsSchema = z.object({ id: z.string().min(1) });

/** For POSTs whose body is optional: Fastify passes `null` when the request has no body. */
const optionalBody = <T extends z.ZodRawShape>(shape: T) =>
  z.preprocess((body) => body ?? {}, z.object(shape));

export const approveDraftBodySchema = optionalBody({ text: replyTextSchema.optional() });

export const rejectDraftBodySchema = optionalBody({ reason: trimmed().max(500).optional() });

export const messageViewSchema = z.object({
  id: z.string(),
  direction: z.enum(MessageDirection),
  senderIgId: z.string(),
  text: z.string(),
  receivedAt: isoDate
});
export type MessageView = z.infer<typeof messageViewSchema>;

export const threadMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50)
});

export const threadMessagesResponseSchema = z.object({ items: z.array(messageViewSchema) });

// ---- shared by the new resources ----

export const idParamsSchema = z.object({ id: z.string().min(1) });
export const okResponseSchema = z.object({ ok: z.literal(true) });

/** Intents a draft can have; rules pick one of these. */
export const intentValues = [
  "general_question",
  "pricing",
  "order_support",
  "shipping",
  "refund",
  "unknown"
] as const;
export const intentEnumSchema = z.enum(intentValues);

// ---- /api/knowledge and /api/business-profile ----

export const knowledgeCategorySchema = z.enum(KnowledgeCategory);

export const knowledgeEntryViewSchema = z.object({
  id: z.string(),
  title: z.string(),
  content: z.string(),
  category: knowledgeCategorySchema,
  enabled: z.boolean(),
  /** False when it's enabled but didn't fit in the prompt budget. */
  inPrompt: z.boolean(),
  updatedAt: isoDate
});
export type KnowledgeEntryView = z.infer<typeof knowledgeEntryViewSchema>;

export const knowledgeListResponseSchema = z.object({
  items: z.array(knowledgeEntryViewSchema),
  budget: z.object({ usedChars: z.number(), budgetChars: z.number(), omitted: z.number() })
});
export type KnowledgeListResponse = z.infer<typeof knowledgeListResponseSchema>;

export const knowledgeEntryBodySchema = z.object({
  title: required("Title").max(120),
  content: required("Content").max(2000),
  category: knowledgeCategorySchema.default(KnowledgeCategory.FAQ),
  enabled: z.boolean().default(true)
});
export type KnowledgeEntryBody = z.infer<typeof knowledgeEntryBodySchema>;

export const businessProfileSchema = z.object({
  name: trimmed().max(120),
  description: trimmed().max(1000).nullable(),
  tone: trimmed().max(300).nullable(),
  signOff: trimmed().max(120).nullable()
});
export type BusinessProfileView = z.infer<typeof businessProfileSchema>;

// ---- /api/drafts/preview ----

export const previewBodySchema = z.object({
  text: required("Message").max(1000),
  segment: contactSegmentSchema.default(ContactSegment.STRANGER)
});

export const previewResponseSchema = z.object({
  reply: z.string(),
  source: z.enum(DraftSource),
  intent: z.string(),
  confidence: z.number(),
  rule: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** What would happen: null = sent automatically, else why it would wait in the inbox. */
  holdReason: z.enum(HoldReason).nullable()
});
export type PreviewResponse = z.infer<typeof previewResponseSchema>;

// ---- /api/rules ----

export const ruleViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  keywords: z.array(z.string()),
  matchMode: z.enum(RuleMatchMode),
  intent: z.string(),
  replyTemplate: z.string(),
  confidence: z.number(),
  priority: z.number(),
  enabled: z.boolean(),
  segments: z.array(contactSegmentSchema),
  requireApproval: z.boolean(),
  timesMatched: z.number(),
  lastMatchedAt: isoDate.nullable()
});
export type RuleView = z.infer<typeof ruleViewSchema>;

export const ruleListResponseSchema = z.object({ items: z.array(ruleViewSchema) });

export const ruleBodySchema = z.object({
  name: required("Name").max(80),
  keywords: z
    .array(trimmed().min(1).max(60))
    .min(1, "Add at least one keyword")
    .max(30)
    .transform((keywords) => [...new Set(keywords.map((k) => k.toLowerCase()))]),
  matchMode: z.enum(RuleMatchMode).default(RuleMatchMode.ANY),
  intent: intentEnumSchema,
  replyTemplate: replyTextSchema,
  confidence: z.number().min(0).max(1).default(0.9),
  enabled: z.boolean().default(true),
  segments: z.array(contactSegmentSchema).default([]),
  requireApproval: z.boolean().default(false)
});
export type RuleBody = z.infer<typeof ruleBodySchema>;

export const ruleReorderBodySchema = z.object({
  ids: z.array(z.string().min(1)).min(1)
});

export const ruleTestBodySchema = z.object({
  text: required("Message").max(1000),
  segment: contactSegmentSchema.default(ContactSegment.STRANGER)
});

export const ruleTestResponseSchema = z.object({ rule: ruleViewSchema.nullable() });

// ---- /api/analytics ----

const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Not a real date");

export const analyticsQuerySchema = z.object({
  /** Inclusive local dates in `tz`. Default: the last 30 days. */
  from: localDate.optional(),
  to: localDate.optional(),
  /** IANA time zone used for day boundaries, e.g. America/Toronto. */
  tz: trimmed().default("UTC")
});
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

const nullableNumber = z.number().nullable();

export const analyticsSummarySchema = z.object({
  range: z.object({ from: z.string(), to: z.string(), tz: z.string() }),
  totals: z.object({
    messages: z.number(),
    drafts: z.number(),
    automationRate: nullableNumber,
    sendErrorRate: nullableNumber
  }),
  daily: z.array(
    z.object({
      day: z.string(),
      messages: z.number(),
      autoSent: z.number(),
      manualSent: z.number()
    })
  ),
  outcomes: z.object({
    autoSent: z.number(),
    approved: z.number(),
    edited: z.number(),
    rejected: z.number(),
    expired: z.number(),
    failed: z.number(),
    pending: z.number()
  }),
  sources: z.array(z.object({ source: z.enum(DraftSource), count: z.number() })),
  intents: z.array(z.object({ intent: z.string(), count: z.number() })),
  /** Seconds from the customer's message to the reply going out. */
  timeToReply: z.object({
    auto: z.object({ p50: nullableNumber, p90: nullableNumber, count: z.number() }),
    manual: z.object({ p50: nullableNumber, p90: nullableNumber, count: z.number() })
  }),
  llm: z.object({
    calls: z.number(),
    failed: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    cacheReadTokens: z.number(),
    cacheWriteTokens: z.number(),
    p50LatencyMs: nullableNumber,
    /** Null when no prices are configured (LLM_PRICE_* env vars). */
    estimatedCostUsd: nullableNumber
  }),
  topRules: z.array(z.object({ id: z.string(), name: z.string(), matches: z.number() })),
  recentFailures: z.array(
    z.object({ at: z.string(), customer: z.string(), error: z.string().nullable() })
  )
});
export type AnalyticsSummary = z.infer<typeof analyticsSummarySchema>;

// ---- /api/demo ----

export const simulateBodySchema = z
  .object({
    text: required("Message").max(1000),
    /** Message as this existing contact… */
    senderIgId: trimmed().min(1).optional(),
    /** …or as a new made-up customer with this username. */
    username: trimmed()
      .regex(/^[a-zA-Z0-9._]{1,30}$/, "Use up to 30 letters, numbers, dots or underscores")
      .optional()
  })
  .refine((body) => Boolean(body.senderIgId) !== Boolean(body.username), {
    message: "Give either senderIgId or username",
    path: ["username"]
  });

export const simulateResponseSchema = z.object({
  ok: z.literal(true),
  messageId: z.string(),
  senderIgId: z.string()
});

// ---- Background jobs ----

export const jobViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Plain-English description, e.g. "Message from @maya". */
  label: z.string(),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
  lastError: z.string().nullable(),
  createdAt: isoDate,
  finishedAt: isoDate.nullable()
});
export type JobView = z.infer<typeof jobViewSchema>;

export const jobsSummarySchema = z.object({
  driver: z.enum(["postgres", "memory"]),
  counts: z.object({
    queued: z.number().int(),
    running: z.number().int(),
    /** Waiting to retry after a failure. */
    retrying: z.number().int(),
    dead: z.number().int()
  }),
  /** Jobs that failed every attempt, newest first (up to 50). */
  dead: z.array(jobViewSchema)
});
export type JobsSummary = z.infer<typeof jobsSummarySchema>;

export const jobIdParamsSchema = z.object({ id: z.string().min(1) });
