import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { ConversationSummary, DraftView, MessageView } from "../../api/types";
import { makeDraft } from "../../test/fixtures";
import { mockApi, renderWithApp } from "../../test/render";
import { ConversationsPage } from "./ConversationsPage";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const summary = (overrides: Partial<ConversationSummary> = {}): ConversationSummary => ({
  threadId: "thread_1",
  customer: {
    senderIgId: "1784_maya",
    segment: "VIP",
    username: "maya.designs",
    name: "Maya Chen",
    profilePicUrl: null
  },
  lastMessage: { text: "Is the tote waterproof?", direction: "IN", at: minutesAgo(5) },
  inboundCount: 2,
  lastInboundAt: minutesAgo(5),
  lastAutoReplyAt: null,
  needsReview: 0,
  ...overrides
});

const MESSAGES: MessageView[] = [
  { id: "m1", direction: "IN", senderIgId: "1784_maya", text: "Hi!", receivedAt: minutesAgo(9) },
  {
    id: "m2",
    direction: "OUT",
    senderIgId: "biz",
    text: "Hello! How can I help?",
    receivedAt: minutesAgo(8)
  },
  {
    id: "m3",
    direction: "IN",
    senderIgId: "1784_maya",
    text: "Is the tote waterproof?",
    receivedAt: minutesAgo(5)
  }
];

function setup({
  conversation = summary(),
  drafts = [] as DraftView[],
  onReply = (): { status?: number; body?: unknown } => ({
    body: { ok: true, outboundMessageId: "out_1", draftId: null }
  })
} = {}) {
  return mockApi(({ method, url }) => {
    if (method === "POST" && url.endsWith("/reply")) return onReply();
    if (url.startsWith("/api/conversations?")) {
      return { body: { items: [conversation], nextCursor: null } };
    }
    if (url.startsWith("/api/conversations/")) return { body: conversation };
    if (url.startsWith("/api/threads/")) return { body: { items: MESSAGES } };
    if (url.startsWith("/api/drafts?")) return { body: { items: drafts, nextCursor: null } };
    if (url.startsWith("/api/drafts/counts")) return { body: { pending: 0, failed: 0 } };
    return { status: 404 };
  });
}

function renderAt(route: string) {
  return renderWithApp(
    <Routes>
      <Route path="/conversations" element={<ConversationsPage />} />
      <Route path="/conversations/:threadId" element={<ConversationsPage />} />
    </Routes>,
    { route }
  );
}

describe("Conversations page", () => {
  it("lists conversations by @username with a preview, and asks you to pick one", async () => {
    setup({ conversation: summary({ needsReview: 1 }) });
    renderAt("/conversations");

    const list = await screen.findByRole("region", { name: "Conversations" });
    const link = await within(list).findByRole("link", { name: /@maya\.designs/ });
    expect(link).toHaveAttribute("href", "/conversations/thread_1");
    expect(within(link).getByText("Is the tote waterproof?")).toBeInTheDocument();
    expect(within(link).getByText("Needs review")).toBeInTheDocument();
    expect(screen.getByText("Pick a conversation")).toBeInTheDocument();
  });

  it("opens a conversation: full thread, profile, and a reply that is sent", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderAt("/conversations/thread_1");

    const pane = await screen.findByRole("region", { name: "Selected conversation" });
    expect(await within(pane).findByText("Hello! How can I help?")).toBeInTheDocument();
    expect(within(pane).getByText(/Maya Chen · 2 messages from them/)).toBeInTheDocument();
    expect(within(pane).getByText(/left to reply/)).toBeInTheDocument();

    await user.type(within(pane).getByRole("textbox", { name: /Reply/ }), "Yes, fully!");
    await user.click(within(pane).getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: "POST",
          url: "/api/conversations/thread_1/reply",
          body: { text: "Yes, fully!" }
        })
      )
    );
    expect(await screen.findByText("Reply sent to @maya.designs.")).toBeInTheDocument();
    expect(within(pane).getByRole("textbox", { name: /Reply/ })).toHaveValue("");
  });

  it("sends with ⌘/Ctrl+Enter", async () => {
    const user = userEvent.setup();
    const calls = setup();
    renderAt("/conversations/thread_1");

    const box = await screen.findByRole("textbox", { name: /Reply/ });
    await user.type(box, "Quick answer");
    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() =>
      expect(calls.some((call) => call.url === "/api/conversations/thread_1/reply")).toBe(true)
    );
  });

  it("shows a waiting draft inline and warns that a typed reply replaces it", async () => {
    setup({ drafts: [makeDraft({ threadId: "thread_1" })] });
    renderAt("/conversations/thread_1");

    const draftCard = await screen.findByRole("article", { name: /Draft for/ });
    expect(within(draftCard).getByRole("button", { name: "Send" })).toBeInTheDocument();
    // The thread is already on screen, so the card doesn't repeat it.
    expect(within(draftCard).queryByRole("button", { name: "Show conversation" })).toBeNull();
    expect(screen.getByText("Or write your own reply")).toBeInTheDocument();
    expect(screen.getByText(/Sending this replaces the drafted reply/)).toBeInTheDocument();
  });

  it("disables replying once the 24-hour window has closed", async () => {
    setup({ conversation: summary({ lastInboundAt: minutesAgo(25 * 60) }) });
    renderAt("/conversations/thread_1");

    expect(await screen.findByText("Reply window closed")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /Reply/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("keeps your text and shows the error when sending fails", async () => {
    const user = userEvent.setup();
    setup({
      onReply: () => ({
        status: 502,
        body: { error: { code: "upstream_failed", message: "Instagram didn't accept it." } }
      })
    });
    renderAt("/conversations/thread_1");

    const box = await screen.findByRole("textbox", { name: /Reply/ });
    await user.type(box, "Hello");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Instagram didn't accept it.")).toBeInTheDocument();
    expect(box).toHaveValue("Hello");
  });
});
