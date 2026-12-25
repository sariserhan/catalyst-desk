import { afterAll, beforeAll, expect, it } from "vitest";
import { etInstant } from "@/domain/time";
import { applyBatch, ensureSessions } from "@/engine/apply";
import { runCycle } from "@/engine/cycle";
import { currentConfig } from "@/engine/evaluate";
import type { Db } from "@/server/db";
import { liveSymbols } from "@/engine/watchlist";
import { testDatabase } from "./db";
/** Watching a stock is only worth something if it gets live prices, even on a day full of news about others. */
let sql: Db, drop: () => Promise<void>;
const NOW = etInstant("2026-12-22", 11, 0),
  NEWS = Array.from({ length: 30 }, (_, i) => `N${String.fromCharCode(65 + (i % 26))}${i < 26 ? "A" : "B"}`),
  later = (min: number) => new Date(+NOW + min * 60_000);
const cycle = async (now: Date) =>
  runCycle(sql, now, await currentConfig(sql, now), { since: new Date(+now - 60_000), shadow: true, deadline: Date.now() + 40_000 });
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  const before = new Date(+NOW - 86_400_000);
  await ensureSessions(sql, NOW);
  await applyBatch(
    sql,
    {
      directory: [...NEWS, "PIN", "ALRT"].map((symbol) => ({
        symbol,
        name: `${symbol} Works Common Stock`,
        exchange: "Nasdaq",
        securityType: "common" as const,
        bankrupt: false,
      })),
      records: 32,
      bytes: 0,
    },
    before,
  );
  await sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_detected_at, last_material_at)
    select issuer_id, 'contract', symbol, symbol || ' wins a contract', 'direct', 'confirmed', 'positive', ${before}, ${before} from desk.instruments where symbol like 'N%'`;
}, 60_000);
afterAll(() => drop?.());
it("gives live prices to stocks you pin or set an alert on before stocks in the news", async () => {
  await cycle(NOW);
  const first = await liveSymbols(sql);
  expect(first).toHaveLength(20);
  expect(first.every((s) => NEWS.includes(s))).toBe(true);
  // One is pinned by its button, the other only has an alert.
  await sql`insert into desk.watchlist (instrument_id, bucket, reason, pinned, alert_move, added_at) select id, 'pinned', 'x', symbol = 'PIN', 0.05, ${NOW} from desk.instruments where symbol in ('PIN','ALRT')`;
  // The next refresh comes before the news stocks have had their minimum time.
  await cycle(later(5));
  const live = await liveSymbols(sql);
  expect(live.slice(0, 2).sort()).toEqual(["ALRT", "PIN"]);
  expect(live).toHaveLength(20);
});
it("sends the alert once when the price passes the limit", async () => {
  const start = etInstant("2026-12-21", 9, 30),
    bar = (symbol: string) => ({
      symbol,
      start,
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      volume: 1e6,
      feed: "sip" as const,
      adjustment: "split" as const,
      timeframe: "day" as const,
    });
  await applyBatch(sql, { bars: [bar("PIN"), bar("ALRT")], records: 2, bytes: 0 }, later(6));
  const price = (symbol: string, p: number, at: Date) => ({ symbol, feed: "iex" as const, bid: p - 0.01, ask: p + 0.01, last: null, at });
  for (const m of [10, 12]) {
    await applyBatch(sql, { quotes: [price("PIN", 94, later(m)), price("ALRT", 103, later(m))], records: 2, bytes: 0 }, later(m));
    await cycle(later(m));
  }
  expect((await sql`select title from desk.alerts where kind = 'move'`).map((a) => a.title)).toEqual(["PIN moved -6.0% today"]);
});
