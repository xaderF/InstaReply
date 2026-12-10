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
  MessageDirection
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
  segment: contactSegmentSchema
});
export type ContactView = z.infer<typeof contactViewSchema>;

export const consoleMessageViewSchema = z.object({
  id: z.string(),
  senderIgId: z.string(),
  segment: contactSegmentSchema,
  text: z.string(),
  intent: z.string().nullable(),
  confidence: z.number().nullable(),
  suggestedReply: z.string().nullable(),
  needsHumanApproval: z.boolean(),
  receivedAt: isoDate
});

export const accountSummaryViewSchema = z.object({
  senderIgId: z.string(),
  segment: contactSegmentSchema,
  inboundCount: z.number(),
  lastInboundAt: isoDate,
  lastInboundText: z.string(),
  lastAutomatedReplyAt: isoDate.nullable()
});

export const consoleStateSchema = z.object({
  connection: connectionViewSchema,
  policies: z.array(policyViewSchema),
  contacts: z.array(contactViewSchema),
  messages: z.array(consoleMessageViewSchema),
  accountSummaries: z.array(accountSummaryViewSchema),
  oauth: z.object({
    ready: z.boolean(),
    startUrl: z.string(),
    configuredRedirect: z.string().nullable()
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
export type SendResponse = z.infer<typeof sendResponseSchema>;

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
  customer: z.object({ igId: z.string(), segment: contactSegmentSchema }),
  message: z.object({ id: z.string(), text: z.string(), receivedAt: isoDate })
});
export type DraftView = z.infer<typeof draftViewSchema>;

export const draftListQuerySchema = z.object({
  /** Omit for every status. */
  status: draftStatusSchema.optional(),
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
