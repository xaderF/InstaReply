import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { KnowledgeEntryView } from "../../api/types";
import { mockApi, renderWithApp } from "../../test/render";
import { KnowledgePage } from "./KnowledgePage";

const entry = (id: string, overrides: Partial<KnowledgeEntryView> = {}): KnowledgeEntryView => ({
  id,
  title: `Fact ${id}`,
  content: `Content ${id}`,
  category: "PRICING",
  enabled: true,
  inPrompt: true,
  updatedAt: new Date().toISOString(),
  ...overrides
});

const PROFILE = { name: "Maya Designs", description: null, tone: null, signOff: null };

function api(
  items: KnowledgeEntryView[],
  omitted = 0,
  onPost: (url: string, body: unknown) => unknown = () => ({})
) {
  return mockApi(({ method, url, body }) => {
    if (url === "/api/business-profile") return { body: PROFILE };
    if (url === "/api/knowledge" && method === "GET") {
      return { body: { items, budget: { usedChars: 7900, budgetChars: 8000, omitted } } };
    }
    return { body: onPost(url, body) };
  });
}

describe("Knowledge page", () => {
  it("shows the budget, and flags facts used only when relevant", async () => {
    api(
      [
        entry("a"),
        entry("b", { inPrompt: false }),
        entry("c", { enabled: false, inPrompt: false })
      ],
      1
    );
    renderWithApp(<KnowledgePage />);

    expect(await screen.findByText("7,900 / 8,000 characters")).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "Prompt budget used" })).toHaveAttribute(
      "aria-valuenow",
      "7900"
    );
    expect(screen.getByText(/1 enabled fact doesn't fit in every reply/)).toHaveTextContent(
      /search picks the most relevant facts first/
    );
    // Only the enabled one that's cut gets the badge, not the one that's simply off.
    expect(screen.getAllByText("When relevant")).toHaveLength(1);
  });

  it("adds a fact", async () => {
    const user = userEvent.setup();
    const calls = api([], 0, (_url, body) => ({ ...entry("new"), ...(body as object) }));
    renderWithApp(<KnowledgePage />);

    await user.click(await screen.findByRole("button", { name: "Add your first fact" }));
    await user.type(screen.getByLabelText(/^Title/), "Ship to Canada");
    await user.selectOptions(screen.getByLabelText("Category"), "SHIPPING");
    await user.type(screen.getByLabelText(/^The fact/), "Yes, $8 flat.");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Fact added.")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST" && c.url === "/api/knowledge")?.body).toEqual({
      title: "Ship to Canada",
      content: "Yes, $8 flat.",
      category: "SHIPPING",
      enabled: true
    });
  });

  it("Try it shows the reply and whether it would wait for you", async () => {
    const user = userEvent.setup();
    api([entry("a")], 0, (url) =>
      url === "/api/drafts/preview"
        ? {
            reply: "Yes! $8 to Canada.",
            source: "LLM",
            intent: "shipping",
            confidence: 0.85,
            rule: null,
            holdReason: "POLICY_NEEDS_APPROVAL"
          }
        : {}
    );
    renderWithApp(<KnowledgePage />);

    await user.type(await screen.findByLabelText("Customer message"), "Ship to Canada?");
    await user.selectOptions(screen.getByLabelText("As a"), "VIP");
    await user.click(screen.getByRole("button", { name: "Draft a reply" }));

    expect(await screen.findByText("Yes! $8 to Canada.")).toBeInTheDocument();
    expect(
      screen.getByText("Would wait in the inbox: VIP contacts need your approval")
    ).toBeInTheDocument();
    expect(screen.getByText("AI draft")).toBeInTheDocument();
  });
});
