import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { PolicyView } from "../../api/types";
import { STORAGE_KEYS } from "../../lib/storage";
import { makeConsoleState } from "../../test/consoleState";
import { mockApi, renderWithApp } from "../../test/render";
import { PoliciesPage } from "./PoliciesPage";

const policy = (segment: PolicyView["segment"]): PolicyView => ({
  segment,
  autoSend: segment === "STRANGER",
  requireHumanApproval: segment === "VIP",
  template: null
});

beforeEach(() => window.localStorage.clear());

describe("Policies page", () => {
  it("shows how many contacts each policy applies to, linking to them", async () => {
    mockApi(() => ({
      body: makeConsoleState({ policies: [policy("STRANGER"), policy("VIP")] })
    }));
    renderWithApp(<PoliciesPage />);

    expect(await screen.findByRole("link", { name: "70 contacts →" })).toHaveAttribute(
      "href",
      "/contacts?segment=STRANGER"
    );
    expect(screen.getByRole("link", { name: "4 contacts →" })).toHaveAttribute(
      "href",
      "/contacts?segment=VIP"
    );
  });

  it("highlights the policy a held draft linked to", async () => {
    mockApi(() => ({
      body: makeConsoleState({ policies: [policy("STRANGER"), policy("VIP")] })
    }));
    renderWithApp(<PoliciesPage />, { route: "/policies#policy-VIP" });

    await screen.findByRole("link", { name: "4 contacts →" });
    const vip = document.getElementById("policy-VIP")!;
    expect(vip).toHaveAttribute("data-highlighted");
    expect(document.getElementById("policy-STRANGER")).not.toHaveAttribute("data-highlighted");
    expect(within(vip).getByText("VIP")).toBeInTheDocument();
  });

  it("completes the 'review policies' setup step when opened", async () => {
    mockApi(() => ({ body: makeConsoleState({ policies: [policy("STRANGER")] }) }));
    renderWithApp(<PoliciesPage />);

    await screen.findByRole("link", { name: "70 contacts →" });
    expect(window.localStorage.getItem(STORAGE_KEYS.policiesReviewed)).not.toBeNull();
  });
});
