import type { DraftView } from "../api/types";

const HOUR = 3_600_000;

export function makeDraft(overrides: Partial<DraftView> = {}): DraftView {
  const now = Date.now();
  return {
    id: "draft_1",
    status: "PENDING",
    text: "Hi! It's $25, shipping included.",
    finalText: null,
    source: "RULE",
    intent: "pricing",
    confidence: 0.82,
    holdReason: "POLICY_NEEDS_APPROVAL",
    rejectReason: null,
    createdAt: new Date(now - HOUR).toISOString(),
    decidedAt: null,
    expiresAt: new Date(now + 20 * HOUR).toISOString(),
    threadId: "thread_1",
    rule: null,
    customer: { igId: "maya.designs", segment: "VIP", username: null, profilePicUrl: null },
    message: {
      id: "msg_1",
      text: "How much is the tote bag?",
      receivedAt: new Date(now - HOUR).toISOString()
    },
    ...overrides
  };
}
