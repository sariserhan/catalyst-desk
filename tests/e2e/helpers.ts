import { expect, type Page } from "@playwright/test";
export async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Simulated data")).toBeVisible();
}
export const control = async (page: Page, name: string, done: string | RegExp) => {
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByText(done)).toBeVisible({ timeout: 40_000 });
};
