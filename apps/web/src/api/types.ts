/**
 * API types, taken from the server's Zod schemas so the two sides can't drift apart.
 * Type-only: nothing from the server ends up in the browser bundle.
 */
export type {
  ConnectionView,
  ConsoleStateView,
  ContactView,
  ContactListItem,
  ContactListResponse,
  ConversationListResponse,
  ConversationSummary,
  DraftCounts,
  DraftListResponse,
  DraftView,
  ErrorResponse,
  JobsSummary,
  JobView,
  MessageView,
  PolicyView,
  AnalyticsSummary,
  BusinessProfileView,
  KnowledgeEntryBody,
  KnowledgeEntryView,
  KnowledgeListResponse,
  PreviewResponse,
  RuleBody,
  RuleView
} from "@server/http/schemas";

import type { ContactView, DraftView, KnowledgeEntryView, RuleView } from "@server/http/schemas";

export type ContactSegment = ContactView["segment"];
export type DraftStatus = DraftView["status"];
export type DraftSource = DraftView["source"];
export type HoldReason = NonNullable<DraftView["holdReason"]>;
export type KnowledgeCategory = KnowledgeEntryView["category"];
export type RuleMatchMode = RuleView["matchMode"];
