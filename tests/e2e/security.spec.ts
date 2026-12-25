import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";
test("private surfaces refuse strangers", async ({ request, page }) => {
  for (const p of ["/api/live", "/api/example", "/api/export/trades", "/api/cron"]) expect((await request.get(p)).status(), p).toBe(401);
  expect((await request.get("/api/cron", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
  expect(await (await request.get("/api/health")).json()).toEqual({ ok: true });
  for (const p of ["/", "/search", "/position", "/results", "/settings", "/event/1"]) {
    await page.goto(p);
    await expect(page).toHaveURL(/login/);
  }
  const r = await request.get("/login"),
    csp = r.headers()["content-security-policy"]!;
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain("unsafe");
  expect(r.headers()["cache-control"]).toContain("no-store");
});
test("a copied cookie dies at sign-out and forged posts are refused", async ({ page, playwright }) => {
  await signIn(page);
  const cookies = await page.context().cookies(),
    c = cookies.find((x) => x.name === "catalyst_demo_session")!;
  expect(c).toMatchObject({ httpOnly: true, sameSite: "Strict" });
  const origin = process.env.E2E_ORIGIN!,
    copy = await playwright.request.newContext({ baseURL: origin, extraHTTPHeaders: { cookie: `${c.name}=${c.value}` } });
  expect((await copy.get("/api/live")).status()).toBe(200);
  await page.goto("/today");
  const action = page.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]));
  await page.getByRole("button", { name: "Watch", exact: true }).click();
  const sent = await action;
  await expect(page.getByRole("button", { name: "Unpin" })).toBeVisible();
  await page.getByRole("button", { name: "Unpin" }).click();
  await expect(page.getByRole("button", { name: "Watch", exact: true })).toBeVisible();
  const forged = await copy.post("/today", {
    headers: {
      ...Object.fromEntries(Object.entries(sent.headers()).filter(([k]) => !["cookie", "content-length", "host"].includes(k))),
      origin: "https://evil.example",
    },
    data: sent.postDataBuffer()!,
  });
  expect(forged.status()).toBeGreaterThanOrEqual(400);
  await page.reload();
  await expect(page.getByRole("button", { name: "Watch", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Password")).toBeVisible();
  expect((await copy.get("/api/live")).status()).toBe(401);
});
test("guessing is limited", async ({ page }) => {
  await page.goto("/login");
  for (let i = 0; i < 9; i++) {
    await page.getByLabel("Password").fill(`wrong-${i}`);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText(i < 8 ? "not right" : "Too many attempts")).toBeVisible();
  }
});
