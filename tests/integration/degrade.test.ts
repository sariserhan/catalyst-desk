import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET as cron } from "@/app/api/cron/route";
import { etInstant } from "@/domain/time";
import { applyBatch } from "@/engine/apply";
import { ProviderError, type Fetcher } from "@/providers/http";
import { tick } from "@/runner/tick";
import type { Db } from "@/server/db";
import { envSchema, resetEnvForTests } from "@/server/env";
import { testDatabase } from "./db";

let sql: Db, drop: () => Promise<void>, url: string;
const NOW = etInstant("2026-12-22", 11),
  KEYS = { ALPACA_API_KEY_ID: "id", ALPACA_API_SECRET_KEY: "s", FINNHUB_API_KEY: "f" };
const ok = (body: string) => ({ status: 200, body, bytes: body.length, headers: {}, notModified: false });
/** Finnhub's key was revoked and the account may not read consolidated prices. Quotes still work. */
const fake: Fetcher = async (u) => {
  if (u.includes("finnhub")) throw new ProviderError("denied", "access denied (401)", undefined, 401);
  if (u.includes("/stocks/bars")) throw new ProviderError("denied", "access denied (403)", undefined, 403);
  if (u.includes("quotes/latest")) return ok(JSON.stringify({ quotes: { SPY: { t: NOW.toISOString(), bp: 600, ap: 600.1 } } }));
  if (u.includes("corporate-actions")) return ok('{"corporate_actions":{},"next_page_token":null}');
  if (u.includes("calendar")) return ok('[{"date":"2026-12-22","open":"09:30","close":"16:00"}]');
  throw new ProviderError("network", "connection failed");
};
beforeAll(async () => {
  ({ sql, drop, url } = await testDatabase());
  await applyBatch(
    sql,
    { directory: [{ symbol: "SPY", name: "SPY", exchange: "NYSE Arca", securityType: "fund", bankrupt: false }], records: 1, bytes: 0 },
    NOW,
  );
}, 60_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  resetEnvForTests();
  const g = globalThis as unknown as { __catalystDb?: Db };
  await g.__catalystDb?.end();
  await drop?.();
});
it("says what a revoked key and a denied feed cost, while other sources keep working", async () => {
  const r = await tick(sql, {
    now: NOW,
    deadline: Date.now() + 30_000,
    env: envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true", ...KEYS }),
    fetch: fake,
  });
  expect(r.ran).toMatchObject({ alpaca_quotes: "ok", alpaca_calendar: "ok", alpaca_actions: "empty", alpaca_daily: "failed:denied", finnhub: "failed:denied" });
  const c = new Map((await sql`select id, error, last_success from desk.connectors`).map((x) => [x.id, x]));
  expect(c.get("finnhub")).toMatchObject({ error: "access denied (401)", last_success: null });
  expect(c.get("alpaca_quotes")!.last_success).not.toBeNull();
  // Without consolidated history nothing becomes eligible, and IEX prices are not used to fill in.
  expect(await sql`select 1 from desk.eligibility where eligible`).toHaveLength(0);
  expect(await sql`select 1 from desk.daily_bars`).toHaveLength(0);
});
it("runs the hosted schedule only when every switch is on", async () => {
  const secret = "c".repeat(32),
    call = async (env: Record<string, string>, header?: string) => {
      vi.unstubAllEnvs();
      for (const k of [...Object.keys(KEYS), "ADANOS_API_KEY", "SENTISENSE_API_KEY", "SAM_GOV_API_KEY", "SEC_USER_AGENT", "OLLAMA_BASE_URL"]) vi.stubEnv(k, "");
      for (const [k, v] of Object.entries({
        CATALYST_SKIP_ENV_FILES: "1",
        DATABASE_URL: url,
        APP_MODE: "research",
        ENABLE_COLLECTION: "false",
        CRON_SECRET: secret,
        ...env,
      }))
        vi.stubEnv(k, v);
      resetEnvForTests();
      return cron(new Request("http://x/api/cron", { headers: header ? { authorization: header } : {} }));
    },
    on = { RUNNER_MODE: "vercel", ENABLE_HOSTED_SCHEDULE: "true", VERCEL_ENV: "production" },
    bearer = `Bearer ${secret}`;
  expect((await call(on)).status).toBe(401);
  expect((await call(on, "Bearer nope")).status).toBe(401);
  expect((await call({ ...on, CRON_SECRET: "" }, "Bearer ")).status).toBe(401);
  for (const off of <Record<string, string>[]>[{ RUNNER_MODE: "worker" }, { ENABLE_HOSTED_SCHEDULE: "false" }, { VERCEL_ENV: "preview" }, { APP_MODE: "demo" }])
    expect((await call({ ...on, ...off }, bearer)).status).toBe(409);
  const both = await Promise.all([call(on, bearer), call(on, bearer)]);
  expect(both.map((r) => r.status)).toEqual([200, 200]);
  const bodies = await Promise.all(both.map((r) => r.json()));
  expect(bodies.filter((b) => b.skipped).length).toBeLessThanOrEqual(1);
  expect(bodies.some((b) => !b.skipped)).toBe(true);
});
