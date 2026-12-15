import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ContactListItem } from "../../api/types";
import { makeConsoleState } from "../../test/consoleState";
import { mockApi, renderWithApp } from "../../test/render";
import { ContactsPage } from "./ContactsPage";

const contact = (
  id: string,
  segment: ContactListItem["segment"] = "STRANGER"
): ContactListItem => ({
  senderIgId: id,
  segment,
  username: null,
  name: null,
  profilePicUrl: null,
  threadId: null,
  lastMessageAt: null
});

describe("Contacts page", () => {
  it("shows the exact total and segment counts, and loads further pages", async () => {
    const user = userEvent.setup();
    const calls = mockApi(({ url }) => {
      if (url.startsWith("/api/app/state")) return { body: makeConsoleState() };
      if (url.includes("cursor=page2")) {
        return { body: { items: [contact("late_1")], total: 77, nextCursor: null } };
      }
      return {
        body: { items: [contact("early_1"), contact("early_2")], total: 77, nextCursor: "page2" }
      };
    });
    renderWithApp(<ContactsPage />);

    expect(await screen.findByText("77 contacts")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /VIP\s*4/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("late_1")).toBeInTheDocument();
    expect(calls.some((call) => call.url.includes("cursor=page2"))).toBe(true);
  });

  it("filters by segment on the server when a segment tile is clicked", async () => {
    const user = userEvent.setup();
    const calls = mockApi(({ url }) => {
      if (url.startsWith("/api/app/state")) return { body: makeConsoleState() };
      const vip = url.includes("segment=VIP");
      return {
        body: {
          items: vip ? [contact("big_client", "VIP")] : [contact("someone")],
          total: vip ? 1 : 1,
          nextCursor: null
        }
      };
    });
    renderWithApp(<ContactsPage />);
    await screen.findByText("someone");

    const vipTile = screen.getByRole("button", { name: /VIP\s*4/ });
    await user.click(vipTile);

    expect(await screen.findByText("big_client")).toBeInTheDocument();
    expect(screen.getByText("1 VIP contact")).toBeInTheDocument();
    expect(vipTile).toHaveAttribute("aria-pressed", "true");
    expect(calls.some((call) => call.url.includes("segment=VIP"))).toBe(true);
  });

  it("searches on the server (debounced) rather than within the loaded page", async () => {
    const user = userEvent.setup();
    const calls = mockApi(({ url }) => {
      if (url.startsWith("/api/app/state")) return { body: makeConsoleState() };
      return { body: { items: [], total: 0, nextCursor: null } };
    });
    renderWithApp(<ContactsPage />);
    await screen.findByText("No contacts yet");

    await user.type(screen.getByRole("searchbox", { name: "Search contacts" }), "maya");

    await waitFor(() => expect(calls.some((call) => call.url.includes("search=maya"))).toBe(true));
    expect(await screen.findByText("No matches")).toBeInTheDocument();
  });

  it("saves a segment change for one row without locking the others", async () => {
    const user = userEvent.setup();
    const calls = mockApi(({ url, method }) => {
      if (url.startsWith("/api/app/state")) return { body: makeConsoleState() };
      if (method === "POST") return { body: { ok: true, contact: contact("a", "VIP") } };
      return { body: { items: [contact("a"), contact("b")], total: 2, nextCursor: null } };
    });
    renderWithApp(<ContactsPage />);
    await screen.findByText("a");

    await user.selectOptions(screen.getByRole("combobox", { name: "Segment for a" }), "VIP");

    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: "POST",
          url: "/api/app/contact-segment",
          body: { senderIgId: "a", segment: "VIP" }
        })
      )
    );
    expect(await screen.findByText("a is now VIP.")).toBeInTheDocument();
  });
});
