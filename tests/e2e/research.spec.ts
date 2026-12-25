import { expect, test } from "@playwright/test";
const file = (name: string, body: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(body) });
test("an empty research desk is honest and usable without any key", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/login");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Nothing has been scanned yet.")).toBeVisible();
  await expect(page.getByText("Collector is not running")).toBeVisible();
  await expect(page.getByText("Simulated data")).toHaveCount(0);
  await page.goto("/talk");
  await expect(page.getByText("Nothing has been counted yet")).toBeVisible();
  await page.goto("/trades");
  await expect(page.getByText("Nothing has been read yet")).toBeVisible();
  await page.goto("/results");
  await expect(page.getByText("Nothing has been measured yet.")).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByText("Collection is off.")).toBeVisible();
  await expect(page.getByText("Not connected. Set FINNHUB_API_KEY").first()).toBeVisible();
  await expect(page.getByText("Off. Explanations are rules-based")).toBeVisible();
  // A rule change seals its own results, and a second change has to say it ends the test.
  const rule = page.getByLabel("Lowest score");
  await rule.fill("72");
  await page.getByLabel("Why are you changing this?").fill("test");
  await page.getByRole("button", { name: "Save rules" }).click();
  await expect(page.getByText("Saved. New decisions start a separate cohort.")).toBeVisible();
  await page.goto("/settings");
  await rule.fill("74");
  await page.getByLabel("Why are you changing this?").fill("again");
  await page.getByRole("button", { name: "Save rules" }).click();
  await expect(page.getByText(/is being tested until/)).toBeVisible();
  await page.goto("/results");
  await expect(page.getByText(/are sealed until/)).toBeVisible();
  await page.getByRole("button", { name: "Open now and void the test" }).click();
  await expect(page.getByText("Opened early, so it does not count")).toBeVisible();
  await page.goto("/settings");
  await page.getByLabel("Handle").fill("not a handle");
  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByText("Enter a full handle")).toBeVisible();
  const prices = "symbol,session_date,open,high,low,close,volume,feed,adjustment\nEXMPL,2026-09-14,50.1,51.2,49.8,50.9,1200000,sip,split\n";
  await page.getByLabel("CSV file", { exact: true }).setInputFiles(file("p.csv", prices));
  await page.getByRole("button", { name: "Check file" }).click();
  await expect(page.getByText("Preview only. Nothing was stored.")).toBeVisible();
  await page.getByLabel("CSV file", { exact: true }).setInputFiles(file("p.csv", prices));
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText("Imported for exploration only")).toBeVisible();
  await page.getByLabel("CSV file", { exact: true }).setInputFiles(file("p.csv", prices));
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText("This file was already imported")).toBeVisible();
  await page
    .getByLabel("Event CSV file")
    .setInputFiles(
      file(
        "e.csv",
        "issuer,headline,public_url,published_at,notes\nEXMPL,Example awarded contract <script>alert(1)</script>,https://example.com/1,2026-09-15,note\n",
      ),
    );
  await page.getByRole("button", { name: "Import events" }).click();
  await expect(page.getByText("1 added as unverified leads")).toBeVisible();
  await page.goto("/today");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Watch EXMPL");
  await expect(page.getByText("<script>alert(1)</script>").first()).toBeVisible();
  await expect(page.getByText("Preview paper trade")).toHaveCount(0);
  await page.getByRole("link", { name: "See the evidence" }).click();
  await page.getByRole("button", { name: "Refresh prices" }).click();
  await expect(page.getByText(/Prices are not connected|another runner/)).toBeVisible({ timeout: 45_000 });
});
