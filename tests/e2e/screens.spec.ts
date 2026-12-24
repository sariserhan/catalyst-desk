import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";
test("every screen fits, passes accessibility checks and is captured", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page);
  const problems: string[] = [];
  const event = await page.getByRole("link", { name: "See the evidence" }).getAttribute("href");
  await page.goto(event!);
  await expect(page.getByText("thinks the $ZALD order is bigger")).toBeVisible();
  const outlook = page.locator("section").filter({ has: page.getByRole("heading", { name: "Past month and next five sessions" }) });
  await expect(outlook.getByRole("img", { name: /range for the next 5 sessions/ })).toBeVisible();
  await expect(outlook.getByText(/80% by design\. It held in \d+ of \d+ earlier/)).toBeVisible();
  await expect(outlook.getByText(/: opened \$[\d.,]+, closed \$[\d.,]+, [+−-]?[\d.]+% from the close before/)).toBeVisible();
  await outlook.getByText("Show as a table").click();
  expect(await outlook.getByRole("table").last().getByRole("row").count()).toBeGreaterThan(18);
  await expect(outlook.getByText(/^None\. In our tests/)).toBeVisible();
  for (const scheme of ["light", "dark"] as const)
    for (const [name, path] of [
      ["today", "/"],
      ["search", "/search"],
      ["event", event!],
      ["position", "/position"],
      ["results", "/results"],
      ["replay", "/results/replay"],
      ["settings", "/settings"],
    ] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 0) problems.push(`${name}: ${over}px sideways`);
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      for (const v of axe.violations)
        problems.push(
          `${scheme} ${name}: ${v.id} ${v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(" "))
            .join(" | ")}`,
        );
      if (scheme === "light" || name === "today")
        await page.screenshot({
          path: `${process.env.E2E_SHOTS ?? "test-results/shots"}/${name}-${info.project.name}${scheme === "dark" ? "-dark" : ""}.png`,
          fullPage: name !== "today" || info.project.name === "mobile",
        });
    }
  expect(problems).toEqual([]);
});
