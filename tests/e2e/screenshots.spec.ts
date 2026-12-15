import { expect, test } from "@playwright/test";

/**
 * README screenshots, from the demo data: `npm run build && npm run screenshots`.
 * Skipped in normal test runs.
 */
test.skip(!process.env.SCREENSHOTS, "Set SCREENSHOTS=1 (npm run screenshots)");
test.use({ viewport: { width: 1360, height: 860 }, colorScheme: "light" });

const OUT = "docs/screenshots";

test("capture README screenshots", async ({ page }) => {
  await page.goto("/app/inbox");
  await page.getByRole("button", { name: "Explore the demo" }).click();
  await expect(page.getByRole("article").first()).toBeVisible();
  await page.screenshot({ path: `${OUT}/inbox.png` });

  await page.goto("/app/conversations");
  await page.getByRole("link", { name: /@jordan_runs/ }).click();
  await expect(page.getByRole("article", { name: /Draft for/ })).toBeVisible();
  await page.screenshot({ path: `${OUT}/conversation.png` });

  await page.getByRole("complementary", { name: "Demo" }).getByRole("button").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.screenshot({ path: `${OUT}/simulate.png` });
  await page.keyboard.press("Escape");

  await page.goto("/app/analytics");
  await expect(page.getByText("Messages per day")).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/analytics.png`, fullPage: true });

  await page.goto("/app/knowledge");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/knowledge.png` });

  await page.goto("/app/rules");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/rules.png` });
});
