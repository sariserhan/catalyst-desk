import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";
test("every screen fits, passes accessibility checks and is captured", async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page);
  const problems: string[] = [];
  // The stock list is at the left edge on a wide screen and folded on a phone. Either way a stock opens its newest story.
  const rail = page.getByRole("navigation", { name: "Stocks" }),
    wide = info.project.name !== "mobile";
  if (!wide) await page.locator("summary", { hasText: /^Stocks/ }).click();
  // Each stock says what the app thinks of it and how solid its news is, without opening it.
  await expect(rail.getByRole("link", { name: /^ZALD/ })).toContainText(
    /(Paper candidate|Watching|Extended|Avoid|Data unavailable|No setup).*(Confirmed|Reported|Rumor|Denied|Disputed|Old news) · /,
  );
  await rail.getByRole("link", { name: /^ZALD/ }).click();
  await expect(page).toHaveURL(/\/event\/\d+$/);
  if (wide) {
    await expect(rail.getByRole("link", { name: /^ZALD/ })).toHaveAttribute("aria-current", "page");
    expect((await rail.boundingBox())!.x).toBe(0);
    // The page uses the whole width the menu leaves.
    const main = (await page.getByRole("main").boundingBox())!,
      view = await page.evaluate(() => document.documentElement.clientWidth);
    expect(Math.abs(main.x + main.width - view)).toBeLessThan(1);
  } else await expect(rail).toBeHidden();
  await page.goto("/today");
  const event = await page.getByRole("link", { name: "See the evidence" }).getAttribute("href");
  await page.goto(event!);
  await expect(page.getByText("thinks the $ZALD order is bigger")).toBeVisible();
  const outlook = page.locator("section").filter({ has: page.getByRole("heading", { name: "The price, and a guess at the next five days" }) }),
    chart = outlook.getByRole("img", { name: /then a guess at the next 5 trading days/ });
  await expect(chart).toBeVisible();
  // One box for each real day and each guessed day. The simple line leaves them out, and the choice is remembered.
  const boxes = chart.locator("g > rect"),
    days = await boxes.count();
  expect(days).toBeGreaterThan(22);
  await outlook.getByRole("button", { name: "Simple line" }).click();
  await expect(boxes).toHaveCount(0);
  await page.reload();
  await expect(outlook.getByRole("button", { name: "Simple line" })).toHaveAttribute("aria-pressed", "true");
  await expect(boxes).toHaveCount(0);
  if (info.project.name !== "mobile") await outlook.screenshot({ path: `${process.env.E2E_SHOTS ?? "test-results/shots"}/chart-line.png` });
  await outlook.getByRole("button", { name: "Candles" }).click();
  await expect(boxes).toHaveCount(days);
  await chart.focus();
  await page.keyboard.press("ArrowRight");
  await expect(outlook.getByText(/^Guess for /)).toBeVisible();
  await expect(outlook.getByText(/the same as flipping a coin\. For ZALD it was right \d+ times/)).toBeVisible();
  await expect(outlook.getByText("The blue part has not happened")).toBeVisible();
  await outlook.getByText("Show as a table").click();
  await expect.poll(() => outlook.getByRole("table").last().getByRole("row").count()).toBeGreaterThan(18);
  // The stock with the biggest jump comes first, and one without a story says so.
  await page.goto("/talk");
  const top = page.getByRole("region", { name: "Who is suddenly being talked about?" }).getByRole("listitem").filter({ hasText: "the normal talk" });
  await expect(top.first()).toContainText("No confirmed reason found");
  await page.getByRole("link", { name: /^Real news found/ }).click();
  await expect(page).toHaveURL(/show=news/);
  await expect(top.first()).toContainText("ZALD");
  const loud = await top.first().getByRole("link").first().getAttribute("href");
  await page.goto(loud!);
  await expect(page.getByText("Kept back for tax")).toBeVisible();
  await page.goto("/trades");
  await expect(page.getByText("4 buyers")).toBeVisible();
  await expect(page.getByText(/made public 20 days later/).first()).toBeVisible();
  // The home page leads to every section, and the menu opens the group a page belongs to.
  await page.goto("/");
  const map = page.getByRole("region", { name: "Where is the market moving?" });
  await expect(map.getByRole("group", { name: /^Map of the largest/ })).toHaveCount(1);
  expect(await map.locator("svg:visible a rect").count()).toBeGreaterThan(80);
  await expect(page.getByRole("region", { name: "Who is suddenly talked about?" })).toContainText("No confirmed reason found");
  const menu = page.getByRole("navigation", { name: "Main" });
  await expect(menu.getByRole("link", { name: "Macro" })).toHaveCount(0);
  await menu.getByRole("link", { name: "Markets" }).click();
  // The stock table sorts, filters, remembers its columns and puts a stock on the watch list.
  const table = page.getByRole("region", { name: "Stocks", exact: true }),
    line = table.getByRole("row");
  await expect(line).toHaveCount(51);
  await table.getByRole("button", { name: "Price" }).click();
  await expect(table.getByRole("columnheader", { name: "Price" })).toHaveAttribute("aria-sort", "descending");
  await table.getByRole("button", { name: "Show 20 more" }).click();
  await expect(line).toHaveCount(71);
  await table.getByRole("searchbox").fill("zcab");
  await expect(line).toHaveCount(1);
  await table.getByRole("searchbox").fill("alder t");
  await expect(line).toHaveCount(2);
  await table.getByRole("button", { name: /^Watch / }).click();
  await expect(table.getByRole("button", { name: /^Stop watching / })).toBeVisible();
  await table.getByRole("button", { name: /^Stop watching / }).click();
  await expect(table.getByRole("button", { name: /^Watch / })).toBeVisible();
  await table.locator("summary", { hasText: "Columns" }).click();
  await table.getByLabel("Volume").uncheck();
  await expect(table.getByRole("columnheader", { name: "Volume" })).toHaveCount(0);
  await page.reload();
  await expect(table.getByRole("columnheader", { name: "Rating" })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Volume" })).toHaveCount(0);
  await page.goto("/markets/map");
  await expect(page.getByRole("heading", { name: "Rose the most" })).toBeVisible();
  await page.goto("/markets/earnings");
  await expect(page.getByText(/^Beat \+[78]\.\d%$/).first()).toBeVisible();
  await expect(page.getByText(/^Miss −9\.\d%$/).first()).toBeVisible();
  // The old address still works.
  await page.goto("/markets/economy");
  await expect(page).toHaveURL(/\/markets\/macro$/);
  await expect(page.getByText(/^(Supportive|Neutral|Hostile) backdrop$/)).toBeVisible();
  await expect(menu.getByRole("link", { name: "Macro" })).toHaveAttribute("aria-current", "page");
  await page.goto("/trades/congress");
  await expect(menu.getByRole("link", { name: "Congress" })).toHaveAttribute("aria-current", "page");
  await expect(menu.getByRole("link", { name: "Insiders" })).not.toHaveAttribute("aria-current", "page");
  for (const scheme of ["light", "dark"] as const)
    for (const [name, path] of [
      ["home", "/"],
      ["today", "/today"],
      ["stories", "/stories"],
      ["markets", "/markets"],
      ["map", "/markets/map"],
      ["etfs", "/markets/etfs"],
      ["options", "/markets/options"],
      ["earnings", "/markets/earnings"],
      ["macro", "/markets/macro"],
      ["congress", "/trades/congress"],
      ["investors", "/investors"],
      ["products", "/products"],
      ["feed-news", "/feeds/news"],
      ["feed-x", "/feeds/x"],
      ["talk", "/talk"],
      ["talk-stock", loud!],
      ["insiders", "/trades"],
      ["search", "/search"],
      ["event", event!],
      ["position", "/position"],
      ["results", "/results"],
      ["replay", "/results/replay"],
      ["settings", "/settings"],
      ["learn", "/learn"],
    ] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 0) problems.push(`${name}: ${over}px sideways`);
      // The security policy silently drops inline styles, which once left every bar empty.
      const styled = await page.locator("main [style]").count();
      if (styled) problems.push(`${name}: ${styled} inline styles`);
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      for (const v of axe.violations)
        problems.push(
          `${scheme} ${name}: ${v.id} ${v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(" "))
            .join(" | ")}`,
        );
      if (scheme === "light" || name === "today" || name === "home")
        await page.screenshot({
          path: `${process.env.E2E_SHOTS ?? "test-results/shots"}/${name}-${info.project.name}${scheme === "dark" ? "-dark" : ""}.png`,
          fullPage: name !== "today" || info.project.name === "mobile",
        });
    }
  expect(problems).toEqual([]);
});
test("the prices at the top slide, and stop when asked", async ({ page }) => {
  await signIn(page);
  const strip = page.getByRole("region", { name: "Prices today" }),
    track = strip.locator(".ticker-track"),
    at = () => track.evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).e);
  await expect(strip.getByRole("link", { name: /^S&P 500/ })).toHaveCount(1);
  const start = await at();
  await expect.poll(at).toBeLessThan(start - 5);
  await strip.getByRole("button", { name: "Stop the sliding prices" }).click();
  await expect(track).toHaveCSS("animation-play-state", "paused");
  const held = await at();
  await page.waitForTimeout(400);
  expect(await at()).toBe(held);
  // The choice is remembered on the next page.
  await page.goto("/markets");
  await expect(strip.getByRole("button", { name: "Let the prices slide" })).toBeVisible();
});
