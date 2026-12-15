import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DraftView } from "../../api/types";
import { makeDraft } from "../../test/fixtures";
import { mockApi, renderWithApp } from "../../test/render";
import { InboxPage } from "./InboxPage";

/** A fake server: drafts disappear from the list once a POST about them succeeds (or 409s). */
function inboxApi(
  initial: DraftView[],
  onPost: (url: string, body: unknown) => { status?: number; body?: unknown }
) {
  let drafts = [...initial];
  return mockApi(({ method, url, body }) => {
    if (method === "POST") {
      const response = onPost(url, body);
      const status = response.status ?? 200;
      if ((status < 400 || status === 409) && !url.endsWith("/regenerate")) {
        drafts = drafts.filter((draft) => !url.includes(`/${draft.id}/`));
      }
      return response;
    }
    if (url.startsWith("/api/drafts/counts"))
      return { body: { pending: drafts.length, failed: 0 } };
    if (url.startsWith("/api/drafts")) return { body: { items: drafts, nextCursor: null } };
    return { status: 404 };
  });
}

const okPost = () => ({ body: {} });

describe("Inbox", () => {
  it("shows a pending draft with why it was held and how long is left", async () => {
    inboxApi([makeDraft()], () => ({}));
    renderWithApp(<InboxPage />);

    const card = await screen.findByRole("article", { name: "Draft for maya.designs" });
    expect(within(card).getByText("How much is the tote bag?")).toBeInTheDocument();
    expect(within(card).getByText(/^Held: VIP contacts need your approval/)).toBeInTheDocument();
    // The hold reason links to the setting that caused it.
    expect(within(card).getByRole("link", { name: "VIP policy" })).toHaveAttribute(
      "href",
      "/policies#policy-VIP"
    );
    expect(within(card).getByText(/left to reply/)).toBeInTheDocument();
    expect(within(card).getByRole("textbox", { name: "Reply" })).toHaveValue(
      "Hi! It's $25, shipping included."
    );
  });

  it("sends an edited reply and removes the card right away", async () => {
    const user = userEvent.setup();
    const calls = inboxApi([makeDraft()], () => ({
      body: { ok: true, draftId: "draft_1", outboundMessageId: "m" }
    }));
    renderWithApp(<InboxPage />);

    const reply = await screen.findByRole("textbox", { name: "Reply" });
    await user.clear(reply);
    await user.type(reply, "It's $25!");
    await user.click(screen.getByRole("button", { name: "Send edited reply" }));

    await waitFor(() => expect(screen.queryByRole("article")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "POST")).toEqual({
      method: "POST",
      url: "/api/drafts/draft_1/approve",
      body: { text: "It's $25!" }
    });
    expect(await screen.findByText("Reply sent to maya.designs.")).toBeInTheDocument();
  });

  it("puts the card back and shows the error when sending fails", async () => {
    const user = userEvent.setup();
    inboxApi([makeDraft()], () => ({
      status: 502,
      body: { error: { code: "upstream_error", message: "Instagram didn't accept the message." } }
    }));
    renderWithApp(<InboxPage />);

    await user.click(await screen.findByRole("button", { name: "Send" }));

    expect(await screen.findByText("Instagram didn't accept the message.")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Draft for maya.designs" })).toBeInTheDocument();
  });

  it("treats a 409 as handled elsewhere: the card stays gone", async () => {
    const user = userEvent.setup();
    inboxApi([makeDraft()], () => ({
      status: 409,
      body: { error: { code: "conflict", message: "Already sent." } }
    }));
    renderWithApp(<InboxPage />);

    await user.click(await screen.findByRole("button", { name: "Reject" }));

    expect(await screen.findByText("Someone already handled this draft.")).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });

  it("disables Send once the reply window has closed", async () => {
    inboxApi([makeDraft({ expiresAt: new Date(Date.now() - 1000).toISOString() })], () => ({}));
    renderWithApp(<InboxPage />);

    expect(await screen.findByText("Reply window closed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("asks before regenerating over your edits", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const calls = inboxApi([makeDraft()], () => ({}));
    renderWithApp(<InboxPage />);

    await user.type(await screen.findByRole("textbox", { name: "Reply" }), " Thanks!");
    await user.click(screen.getByRole("button", { name: "Regenerate" }));

    expect(confirm).toHaveBeenCalled();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("shows an empty state when nothing needs review", async () => {
    inboxApi([], () => ({}));
    renderWithApp(<InboxPage />);
    expect(await screen.findByText("You're all caught up")).toBeInTheDocument();
  });

  // ---- keyboard and links ----

  it("moves between drafts with J/K and edits with E", async () => {
    const user = userEvent.setup();
    inboxApi(
      [
        makeDraft({ id: "d1", customer: { ...makeDraft().customer, igId: "first" } }),
        makeDraft({ id: "d2", customer: { ...makeDraft().customer, igId: "second" } })
      ],
      okPost
    );
    renderWithApp(<InboxPage />);

    const first = await screen.findByRole("article", { name: "Draft for first" });
    const second = screen.getByRole("article", { name: "Draft for second" });
    expect(first).toHaveAttribute("data-active");

    await user.keyboard("j");
    expect(second).toHaveAttribute("data-active");
    expect(second).toHaveFocus();

    await user.keyboard("e");
    expect(within(second).getByRole("textbox")).toHaveFocus();

    // Typing a "k" in the reply box is text, not navigation.
    await user.keyboard("k");
    expect(second).toHaveAttribute("data-active");

    await user.keyboard("{Escape}");
    expect(second).toHaveFocus();
    await user.keyboard("k");
    expect(first).toHaveAttribute("data-active");
  });

  it("sends the focused draft with ⌘/Ctrl+Enter", async () => {
    const user = userEvent.setup();
    const calls = inboxApi([makeDraft()], okPost);
    renderWithApp(<InboxPage />);

    const card = await screen.findByRole("article", { name: /Draft for/ });
    await user.click(within(card).getByRole("textbox"));
    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() =>
      expect(calls.some((call) => call.url === "/api/drafts/draft_1/approve")).toBe(true)
    );
  });

  it("links each draft to its full conversation", async () => {
    inboxApi([makeDraft()], okPost);
    renderWithApp(<InboxPage />);

    const card = await screen.findByRole("article", { name: /Draft for/ });
    expect(within(card).getByRole("link", { name: "Open →" })).toHaveAttribute(
      "href",
      "/conversations/thread_1"
    );
  });

  it("confirms a send even when the server answers after the card is gone", async () => {
    // Real networks are slower than React: the card is removed optimistically first.
    const user = userEvent.setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let drafts = [makeDraft()];
    globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (init.method === "POST") {
        await gate;
        drafts = [];
        return new Response("{}", { status: 200 });
      }
      if (!url.startsWith("/api/drafts")) return new Response("{}", { status: 404 });
      const body = url.startsWith("/api/drafts/counts")
        ? { pending: drafts.length, failed: 0 }
        : { items: drafts, nextCursor: null };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    renderWithApp(<InboxPage />);

    const card = await screen.findByRole("article", { name: /Draft for/ });
    await user.click(within(card).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: /Draft for/ })).toBeNull());

    release();
    expect(await screen.findByText("Reply sent to maya.designs.")).toBeInTheDocument();
  });
});
