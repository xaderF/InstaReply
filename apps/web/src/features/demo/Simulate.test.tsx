import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ContactListItem } from "../../api/types";
import { AppShell } from "../../components/layout/AppShell";
import { makeConsoleState } from "../../test/consoleState";
import { mockApi, renderWithApp } from "../../test/render";
import { ConnectionPage } from "../connection/ConnectionPage";

const contact: ContactListItem = {
  senderIgId: "demo_jordan",
  segment: "VIP",
  username: "jordan_runs",
  name: "Jordan Lee",
  profilePicUrl: null,
  threadId: "t1",
  lastMessageAt: null
};

function api(demo: { enabled: boolean; simulator: boolean; resetHours?: number }) {
  return mockApi(({ url, method }) => {
    if (method === "POST" && url === "/api/demo/simulate") {
      return { body: { ok: true, messageId: "demo_sim_1", senderIgId: "demo_sim_x" } };
    }
    if (url.startsWith("/api/app/state")) {
      return { body: makeConsoleState({ demo: { resetHours: 0, ...demo } }) };
    }
    if (url.startsWith("/api/contacts")) {
      return { body: { items: [contact], total: 1, nextCursor: null } };
    }
    if (url.startsWith("/api/drafts/counts")) return { body: { pending: 0, failed: 0 } };
    return { status: 404 };
  });
}

describe("Simulate a DM", () => {
  it("isn't offered when the server doesn't allow it", async () => {
    const calls = api({ enabled: false, simulator: false });
    renderWithApp(<AppShell />, { route: "/inbox" });

    await waitFor(() => expect(calls.some((c) => c.url === "/api/app/state")).toBe(true));
    await screen.findByRole("navigation", { name: "Main" });
    expect(screen.queryByRole("button", { name: /Simulate a DM/ })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Demo" })).toBeNull();
  });

  it("sends a message from a new customer with a sample text, then closes", async () => {
    const user = userEvent.setup();
    const calls = api({ enabled: false, simulator: true });
    renderWithApp(<AppShell />, { route: "/inbox" });

    await user.click(await screen.findByRole("button", { name: /Simulate a DM/ }));
    const dialog = screen.getByRole("dialog", { name: "Simulate a DM" });

    const username = within(dialog).getByRole("textbox", { name: /username/ });
    await user.clear(username);
    await user.type(username, "new.buyer");
    await user.click(within(dialog).getByRole("button", { name: /Where's my delivery/ }));
    await user.click(within(dialog).getByRole("button", { name: "Send message" }));

    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: "POST",
          url: "/api/demo/simulate",
          body: { username: "new.buyer", text: "Where's my delivery? It's been a week" }
        })
      )
    );
    expect(await screen.findByText(/Message from @new\.buyer received/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("can message as an existing contact", async () => {
    const user = userEvent.setup();
    const calls = api({ enabled: false, simulator: true });
    renderWithApp(<AppShell />, { route: "/inbox" });

    await user.click(await screen.findByRole("button", { name: /Simulate a DM/ }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("radio", { name: "Existing contact" }));
    expect(
      await within(dialog).findByRole("option", { name: "@jordan_runs · VIP" })
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Send message" }));

    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({
          url: "/api/demo/simulate",
          body: { senderIgId: "demo_jordan", text: "Hi! How much is the large tote?" }
        })
      )
    );
  });

  it("won't send an invalid username, and Escape closes the dialog", async () => {
    const user = userEvent.setup();
    api({ enabled: false, simulator: true });
    renderWithApp(<AppShell />, { route: "/inbox" });

    await user.click(await screen.findByRole("button", { name: /Simulate a DM/ }));
    const dialog = screen.getByRole("dialog");
    const username = within(dialog).getByRole("textbox", { name: /username/ });
    await user.clear(username);
    await user.type(username, "has spaces");
    expect(within(dialog).getByText(/Letters, numbers, dots/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Send message" })).toBeDisabled();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("demo deployments explain themselves in a banner", async () => {
    api({ enabled: true, simulator: true, resetHours: 6 });
    renderWithApp(<AppShell />, { route: "/inbox" });

    const banner = await screen.findByRole("complementary", { name: "Demo" });
    expect(within(banner).getByText(/resets every 6 hours/)).toBeInTheDocument();
    await userEvent.setup().click(within(banner).getByRole("button", { name: "Simulate a DM" }));
    expect(screen.getByRole("dialog", { name: "Simulate a DM" })).toBeInTheDocument();
  });

  it("the Connection page hides account controls in a demo", async () => {
    api({ enabled: true, simulator: true });
    renderWithApp(<ConnectionPage />);

    expect(await screen.findByRole("note")).toHaveTextContent(
      /connecting an account is turned off/
    );
    expect(screen.queryByText(/Connect manually/)).toBeNull();
  });
});
