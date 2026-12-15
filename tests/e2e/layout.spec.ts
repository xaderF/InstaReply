import { expect, test } from "@playwright/test";

const PAGES = [
  "inbox",
  "conversations",
  "analytics",
  "knowledge",
  "rules",
  "policies",
  "contacts",
  "connection",
  "settings"
];

test("every page fits the screen without sideways scrolling, and has no console errors", async ({
  page
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto("/app/inbox");
  await page.getByRole("button", { name: "Explore the demo" }).click();

  for (const path of PAGES) {
    await page.goto(`/app/${path}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${path} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(1);
  }

  expect(errors).toEqual([]);
});

test("every page is reachable from the navigation", async ({ page }) => {
  await page.goto("/app/inbox");
  await page.getByRole("button", { name: "Explore the demo" }).click();
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const label of ["Conversations", "Knowledge", "Analytics", "Settings"]) {
    await nav.getByRole("link", { name: label }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      label === "Knowledge" ? /Knowledge/ : label
    );
  }
});
