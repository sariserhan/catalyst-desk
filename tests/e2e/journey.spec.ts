import { expect, test } from "@playwright/test";
import { control, signIn } from "./helpers";
test("the whole journey", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("request", (r) => {
    if (!r.url().startsWith(process.env.E2E_ORIGIN!) && !r.url().startsWith("data:")) errors.push(`outbound ${r.url()}`);
  });
  await signIn(page);
  await page.getByRole("link", { name: "See today’s check" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("meets every rule");
  await page.getByRole("link", { name: "See the evidence" }).click();
  await expect(page.getByRole("heading", { name: "Evidence", exact: true })).toBeVisible();
  await expect(page.getByText("stated as committed")).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.locator("#global-search")).toBeFocused();
  await page.locator("#global-search").fill("Defense contract leads with less than 2% price movement");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Moved under 2%")).toBeVisible();
  await page.getByPlaceholder("Name this search").fill("My defense leads");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "My defense leads" })).toBeVisible();
  await page.goto("/today");
  await page.getByRole("button", { name: "Watch", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unpin" })).toBeVisible();
  await page.getByText("Preview paper trade").click();
  await expect(page.getByText("Planned risk", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Open paper position" }).click();
  await expect(page.getByText("Waiting to fill")).toBeVisible();
  await control(page, "Next event", "Clock advanced");
  await expect(page.getByRole("region", { name: "Your position" }).getByText("Hold")).toBeVisible();
  await expect(page.getByRole("button", { name: "Close position" })).toBeVisible();
  await control(page, "Next session", "Clock advanced");
  await page.goto("/position");
  await expect(page.getByText(/Adverse disclosure|Stop|Take profit at/).first()).toBeVisible();
  const close = page.getByRole("button", { name: "Close position" });
  if (await close.isVisible()) {
    page.once("dialog", (d) => d.accept());
    await page.getByLabel("Why now").fill("An offering changes the case");
    await close.click();
  }
  await expect(page.getByText("No open position")).toBeVisible();
  await page.goto("/results");
  await expect(page.getByRole("heading", { name: "Four policies compared" })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV" }).first().click()]);
  expect(file.suggestedFilename()).toBe("catalyst-demo-trades.csv");
  await control(page, "Reset demo", "Demo reset");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Password")).toBeVisible();
  await page.goto("/results");
  await expect(page).toHaveURL(/login/);
  expect(errors).toEqual([]);
});
