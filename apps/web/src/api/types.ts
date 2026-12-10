/**
 * API types, taken from the server's Zod schemas so the two sides can't drift apart.
 * Type-only: nothing from the server ends up in the browser bundle.
 */
export type {
  ConnectionView,
  ConsoleStateView,
  ContactView,
  DraftCounts,
  DraftListResponse,
  DraftView,
  ErrorResponse,
  MessageView,
  PolicyView,
  SendResponse
} from "@server/http/schemas";

import type { ContactView, DraftView } from "@server/http/schemas";

export type ContactSegment = ContactView["segment"];
export type DraftStatus = DraftView["status"];
export type DraftSource = DraftView["source"];
export type HoldReason = NonNullable<DraftView["holdReason"]>;
