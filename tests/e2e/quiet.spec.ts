import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";
test("a healthy day with nothing to trade says so", async ({ page }) => {
  await signIn(page);
  await expect(page.getByText("No setup qualifies right now. That is a normal result")).toBeVisible();
  await page.goto("/today");
  await expect(page.getByText("No setup qualifies right now.")).toBeVisible();
  await expect(page.getByText("That is a normal result.")).toBeVisible();
  await expect(page.getByText("2 of 2 sources reporting")).toBeVisible();
  await expect(page.getByText(/Open until/)).toBeVisible();
  await expect(page.getByText("Preview paper trade")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});
