/**
 * Request and response shapes for the JSON API. Routes validate against these, and the web
 * console imports the exported types, so both sides agree on the contract.
 *
 * Response schemas also act as an allowlist: fields not listed here are dropped before the
 * response is sent.
 */
import { ConnectionStatus, ContactSegment } from "@prisma/client";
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
export const replyTextSchema = required("Reply text").max(1000, "Replies are limited to 1000 characters");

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
  outbound: z.object({ id: z.string(), text: z.string().nullable(), receivedAt: isoDate })
});
