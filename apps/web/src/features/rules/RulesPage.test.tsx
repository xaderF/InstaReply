import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { RuleView } from "../../api/types";
import { mockApi, renderWithApp } from "../../test/render";
import { RulesPage } from "./RulesPage";

const rule = (id: string, name: string, priority: number): RuleView => ({
  id,
  name,
  keywords: [name.toLowerCase()],
  matchMode: "ANY",
  intent: "pricing",
  replyTemplate: `${name} reply`,
  confidence: 0.9,
  priority,
  enabled: true,
  segments: [],
  requireApproval: false,
  timesMatched: priority === 1 ? 42 : 0,
  lastMatchedAt: priority === 1 ? new Date().toISOString() : null
});

const RULES = [rule("a", "Pricing", 1), rule("b", "Shipping", 2), rule("c", "Refunds", 3)];

const names = () =>
  screen
    .getAllByRole("listitem", { name: /^Rule \d/ })
    .map((item) => item.getAttribute("aria-label"));

describe("Rules page", () => {
  it("lists rules in priority order with their match counts", async () => {
    mockApi(() => ({ body: { items: RULES } }));
    renderWithApp(<RulesPage />);

    await screen.findByRole("listitem", { name: "Rule 1: Pricing" });
    expect(names()).toEqual(["Rule 1: Pricing", "Rule 2: Shipping", "Rule 3: Refunds"]);
    expect(screen.getByText(/Matched 42× · last just now/)).toBeInTheDocument();
    expect(screen.getAllByText("Not matched yet")).toHaveLength(2);
  });

  it("moves a rule down right away and sends the full new order", async () => {
    const user = userEvent.setup();
    const calls = mockApi(({ method, body }) =>
      method === "POST"
        ? {
            body: {
              items: (body as { ids: string[] }).ids.map((id, i) => ({
                ...RULES.find((r) => r.id === id)!,
                priority: i + 1
              }))
            }
          }
        : { body: { items: RULES } }
    );
    renderWithApp(<RulesPage />);

    await user.click(await screen.findByRole("button", { name: "Move Pricing down" }));

    expect(names()).toEqual(["Rule 1: Shipping", "Rule 2: Pricing", "Rule 3: Refunds"]);
    expect(calls.find((c) => c.method === "POST")).toMatchObject({
      url: "/api/rules/reorder",
      body: { ids: ["b", "a", "c"] }
    });
  });

  it("puts the order back if saving it fails", async () => {
    const user = userEvent.setup();
    mockApi(({ method }) =>
      method === "POST"
        ? { status: 500, body: { error: { code: "internal", message: "Database unavailable" } } }
        : { body: { items: RULES } }
    );
    renderWithApp(<RulesPage />);

    await user.click(await screen.findByRole("button", { name: "Move Refunds up" }));

    expect(await screen.findByText("Database unavailable")).toBeInTheDocument();
    await waitFor(() =>
      expect(names()).toEqual(["Rule 1: Pricing", "Rule 2: Shipping", "Rule 3: Refunds"])
    );
  });

  it("the Try it panel highlights the rule that would answer", async () => {
    const user = userEvent.setup();
    mockApi(({ url }) =>
      url === "/api/rules/test" ? { body: { rule: RULES[1] } } : { body: { items: RULES } }
    );
    renderWithApp(<RulesPage />);

    await user.type(await screen.findByLabelText("Customer message"), "where is my parcel");
    await user.click(screen.getByRole("button", { name: "Check rules" }));

    expect(
      await screen.findByText("Shipping reply", { selector: "p[class*=bubble]" })
    ).toBeInTheDocument();
    const shipping = screen.getByRole("listitem", { name: "Rule 2: Shipping" });
    expect(shipping).toHaveAttribute("data-highlighted");
    expect(within(shipping).getByText("Shipping reply")).toBeInTheDocument();
  });
});
