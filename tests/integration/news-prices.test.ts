import { afterAll, beforeAll, expect, it } from "vitest";
import { settledSession } from "@/domain/time";
import { applyBatch } from "@/engine/apply";
import { tick } from "@/runner/tick";
import { envSchema } from "@/server/env";
import { testDatabase } from "./db";
let sql: Awaited<ReturnType<typeof testDatabase>>["sql"], drop: () => Promise<void>;
const NOW = new Date("2026-12-23T02:00:00Z"),
  asked: string[] = [];
const run = (now: Date) =>
  tick(sql, {
    now,
    deadline: Date.now() + 30_000,
    env: envSchema.parse({
      APP_MODE: "research",
      ENABLE_COLLECTION: "true",
      SEC_USER_AGENT: "test test@example.com",
      ALPACA_API_KEY_ID: "k",
      ALPACA_API_SECRET_KEY: "s",
    }),
    only: ["alpaca_news"],
    force: true,
    fetch: async (url) => {
      const q = new URL(String(url)).searchParams;
      asked.push(q.get("symbols")!);
      return {
        status: 200,
        headers: {},
        bytes: 1,
        body: JSON.stringify({
          bars: { SMOL: [{ t: `${settledSession(now)}T05:00:00Z`, o: 2, h: 2.2, l: 1.9, c: 2.1, v: 1000 }] },
          next_page_token: null,
        }),
      } as never;
    },
  });
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  const company = (symbol: string) => ({ symbol, name: `${symbol} Corp Common Stock`, exchange: "Nasdaq", securityType: "common" as const, bankrupt: false });
  await applyBatch(sql, { directory: [company("SMOL"), company("QUIET")], records: 2, bytes: 0 }, new Date(+NOW - 86_400_000));
  await sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_detected_at, last_material_at)
    select issuer_id, 'other', 'x', 'A story', 'direct', 'reported', 'unknown', ${NOW}, ${NOW} from desk.instruments where symbol = 'SMOL'`;
}, 60_000);
afterAll(() => drop());
it("fetches daily prices for a small company in the news, once per session, and nothing else", async () => {
  expect((await run(NOW)).ran).toEqual({ alpaca_news: "ok" });
  expect(asked).toEqual(["SMOL"]);
  expect(await sql`select i.symbol, b.close::float from desk.daily_bars b join desk.instruments i on i.id = b.instrument_id`).toMatchObject([
    { symbol: "SMOL", close: 2.1 },
  ]);
  expect((await run(new Date(+NOW + 1_000_000))).ran).toEqual({ alpaca_news: "unchanged" });
  expect(asked).toHaveLength(1);
  // Having a chart does not make a thinly traded stock acceptable.
  const [e] = await sql`select eligible from desk.eligibility`;
  expect(e?.eligible ?? false).toBe(false);
});
