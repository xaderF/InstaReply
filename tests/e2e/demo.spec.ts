import { expect, type Page, test } from "@playwright/test";

/** One-click demo sign-in, landing on `path`. */
async function enterDemo(page: Page, path = "/app/inbox") {
  await page.goto(path);
  await expect(page).toHaveURL(/\/login/);
  await page.getByRole("button", { name: "Explore the demo" }).click();
  await expect(page).toHaveURL(new RegExp(path.replace(/\//g, "\\/")));
}

test("a visitor enters the demo and sees seeded drafts waiting", async ({ page }) => {
  await enterDemo(page);

  await expect(page.getByRole("complementary", { name: "Demo" })).toContainText("Public demo");
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
  await expect(page.getByRole("article", { name: /Draft for @/ }).first()).toBeVisible();
  // Demo visitors get the banner, not the owner's setup checklist.
  await expect(page.getByRole("region", { name: "Get set up" })).toHaveCount(0);
});

test("a simulated pricing DM from a new customer is answered automatically", async ({ page }) => {
  await enterDemo(page);
  const username = `e2e.price.${Date.now() % 100000}`;

  await page.getByRole("complementary", { name: "Demo" }).getByRole("button").click();
  const dialog = page.getByRole("dialog", { name: "Simulate a DM" });
  await dialog.getByRole("textbox", { name: /username/ }).fill(username);
  await dialog.getByRole("button", { name: /How much is the large tote/ }).click();
  await dialog.getByRole("button", { name: "Send message" }).click();

  await expect(page).toHaveURL(/\/app\/conversations$/);
  // Live updates bring the new conversation in; the pricing rule already replied.
  const item = page.getByRole("link", { name: new RegExp(`@${username.replace(/\./g, "\\.")}`) });
  await expect(item).toContainText("You: Thanks for reaching out");
  await item.click();
  const pane = page.getByRole("region", { name: "Selected conversation" });
  await expect(pane.getByText("Hi! How much is the large tote?")).toBeVisible();
  await expect(pane.getByText(/Our pricing depends on your needs/)).toBeVisible();
});

test("a VIP's refund request is held; editing and sending it from the conversation works", async ({
  page
}) => {
  await enterDemo(page);

  await page
    .getByRole("button", { name: /Simulate a DM/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Simulate a DM" });
  await dialog.getByRole("radio", { name: "Existing contact" }).click();
  await dialog.getByRole("combobox").selectOption({ label: "@jordan_runs · VIP" });
  await dialog.getByRole("button", { name: /I want a refund/ }).click();
  await dialog.getByRole("button", { name: "Send message" }).click();

  await page.getByRole("link", { name: /@jordan_runs/ }).click();
  const pane = page.getByRole("region", { name: "Selected conversation" });
  await expect(pane.getByText("My bag arrived damaged, I want a refund")).toBeVisible();

  const draft = pane.getByRole("article", { name: "Draft for @jordan_runs" });
  await expect(draft).toContainText("Held: Auto-send is off for VIP contacts");
  await draft.getByRole("textbox").fill("So sorry! A replacement is on its way today.");
  await draft.getByRole("button", { name: "Send edited reply" }).click();

  await expect(page.getByText("Reply sent to @jordan_runs.")).toBeVisible();
  await expect(pane.getByText("So sorry! A replacement is on its way today.")).toBeVisible();
  await expect(pane.getByRole("article", { name: /Draft for/ })).toHaveCount(0);
});

test("the inbox works from the keyboard", async ({ page }) => {
  await enterDemo(page);
  const cards = page.getByRole("article", { name: /Draft for @/ });
  await expect(cards.nth(1)).toBeVisible();

  await page.keyboard.press("j");
  await expect(cards.nth(1)).toHaveAttribute("data-active", "true");
  await page.keyboard.press("e");
  await expect(cards.nth(1).getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("k");
  await expect(cards.nth(0)).toHaveAttribute("data-active", "true");
});

test("account settings are locked in the demo", async ({ page }) => {
  await enterDemo(page, "/app/connection");
  await expect(page.getByRole("note")).toContainText("connecting an account is turned off");
  await expect(page.getByText("Connect manually")).toHaveCount(0);

  const response = await page.request.post("/api/app/connection/manual", {
    data: { accessToken: "x", igBusinessAccountId: "y" }
  });
  expect(response.status()).toBe(403);
});

test("analytics shows live counts and charts", async ({ page }) => {
  await enterDemo(page, "/app/analytics");
  await expect(page.getByRole("region", { name: "Right now" })).toContainText("Needs review");
  await expect(page.getByText("Messages per day")).toBeVisible();
});
