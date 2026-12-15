import type { ConsoleStateView } from "../api/types";

/** A console state payload for tests. */
export function makeConsoleState(overrides: Partial<ConsoleStateView> = {}): ConsoleStateView {
  return {
    connection: {
      id: "conn_1",
      status: "CONNECTED",
      pageId: "page_1",
      pageName: "Tote Co.",
      igBusinessAccountId: "ig_1",
      tokenType: "manual",
      scope: "manual",
      lastError: null,
      tokenExpiresAt: null,
      connectedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      hasAccessToken: true
    },
    policies: [],
    stats: {
      customers: 12,
      messages: 40,
      knowledgeEntries: 3,
      segmentCounts: { FRIEND: 1, KNOWN: 2, STRANGER: 70, VIP: 4 }
    },
    oauth: { ready: false, startUrl: "/oauth/meta/start", configuredRedirect: null },
    demo: { enabled: false, simulator: false, resetHours: 0 },
    ...overrides
  };
}
