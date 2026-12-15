import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { STORAGE_KEYS } from "../../lib/storage";
import { makeConsoleState } from "../../test/consoleState";
import { mockApi, renderWithApp } from "../../test/render";
import { SetupChecklist } from "./SetupChecklist";

const baseState = makeConsoleState();

function stateWith(overrides: { connected?: boolean; facts?: number; messages?: number }) {
  return makeConsoleState({
    connection: {
      ...baseState.connection,
      status: overrides.connected === false ? "DISCONNECTED" : "CONNECTED"
    },
    stats: {
      ...baseState.stats,
      knowledgeEntries: overrides.facts ?? 0,
      messages: overrides.messages ?? 0
    }
  });
}

beforeEach(() => window.localStorage.clear());

describe("Setup checklist", () => {
  it("marks steps done from real data and links to the rest", async () => {
    mockApi(() => ({ body: stateWith({ connected: true, facts: 0, messages: 0 }) }));
    renderWithApp(<SetupChecklist />);

    const card = await screen.findByRole("region", { name: "Get set up" });
    expect(within(card).getByText("1 of 4 done")).toBeInTheDocument();
    expect(within(card).getByText("(done)")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Add business facts" })).toHaveAttribute(
      "href",
      "/knowledge"
    );
    expect(within(card).getByRole("link", { name: "Review reply policies" })).toHaveAttribute(
      "href",
      "/policies"
    );
  });

  it("counts the policies step once the Policies page has been opened", async () => {
    window.localStorage.setItem(STORAGE_KEYS.policiesReviewed, "2026-12-01");
    mockApi(() => ({ body: stateWith({ connected: false, facts: 2, messages: 0 }) }));
    renderWithApp(<SetupChecklist />);

    expect(await screen.findByText("2 of 4 done")).toBeInTheDocument();
  });

  it("disappears when everything is done", async () => {
    window.localStorage.setItem(STORAGE_KEYS.policiesReviewed, "2026-12-01");
    const calls = mockApi(() => ({ body: stateWith({ facts: 1, messages: 3 }) }));
    renderWithApp(<SetupChecklist />);

    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("region", { name: "Get set up" })).toBeNull();
  });

  it("can be dismissed, and stays dismissed", async () => {
    const user = userEvent.setup();
    mockApi(() => ({ body: stateWith({}) }));
    const first = renderWithApp(<SetupChecklist />);

    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("region", { name: "Get set up" })).toBeNull();
    first.unmount();

    renderWithApp(<SetupChecklist />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("region", { name: "Get set up" })).toBeNull();
  });
});
