import { DEFAULTS } from "@/domain/config";
import { etInstant, sessionsBetween } from "@/domain/time";
import { applyBatch, ensureSessions } from "@/engine/apply";
import { currentConfig } from "@/engine/evaluate";
import { processPositions } from "@/engine/journal";
import { refreshEligibility, snapshot } from "@/engine/market";
import type { BarRow } from "@/providers/types";
import { testDatabase } from "./db";

export const DAY = "2026-09-16",
  at = (h: number, m = 0, s = 0) => etInstant(DAY, h, m, s),
  T = at(11),
  later = (s: number) => new Date(+T + s * 1000);
export const bar = (symbol: string, start: Date, c: number, range: number, volume: number, timeframe: BarRow["timeframe"], high?: number): BarRow => ({
  symbol,
  start,
  open: c,
  close: c,
  high: high ?? c * (1 + range / 2),
  low: c * (1 - range / 2),
  volume,
  feed: "sip",
  adjustment: "split",
  timeframe,
});
/** One company priced so the specification's worked example holds: P = $50, N = 4%, prior swing high $54. */
export async function scene() {
  const { sql, drop, url, owner } = await testDatabase();
  const quote = (symbol: string, bid: number, ask: number, when: Date) =>
    applyBatch(sql, { quotes: [{ symbol, feed: "iex", bid, ask, last: null, at: when }], records: 1, bytes: 0 }, when);
  const halts = (when: Date) =>
    sql`insert into desk.connectors (id, last_success) values ('halts', ${when}), ('calendar_events', ${when}) on conflict (id) do update set last_success = excluded.last_success`;
  const step = async (when: Date) => {
    await halts(when);
    const s = await snapshot(sql, when, DEFAULTS);
    await processPositions(sql, s, cfg);
    return s;
  };
  const pos = async () => (await sql`select * from desk.positions order by id desc limit 1`)[0]!;

  const start = etInstant("2026-05-01", 12);
  await ensureSessions(sql, T);
  await applyBatch(
    sql,
    {
      directory: ["NWS", "SPY", "XLK"].map((symbol) => ({
        symbol,
        name: symbol === "NWS" ? "Northwind Systems Common Stock" : symbol,
        exchange: "Nasdaq",
        securityType: symbol === "NWS" ? "common" : "fund",
        bankrupt: false,
      })),
      records: 3,
      bytes: 0,
    },
    start,
  );
  await sql`update desk.issuers set sector = 'Technology' where name = 'Northwind Systems'`;
  const days = sessionsBetween("2026-05-01", "2026-09-15");
  const bars = days.flatMap((d, i) => [
    bar("NWS", d.openAt, 49.5, 0.04, 2_000_000, "day", i === days.length - 6 ? 54 : undefined),
    bar("SPY", d.openAt, 500, 0.01, 1e7, "day"),
    bar("XLK", d.openAt, 200, 0.01, 1e7, "day"),
  ]);
  for (const b of bars) if (b.symbol === "NWS" && b.high !== 54) b.high = 50.4;
  for (const b of bars) if (b.symbol === "NWS") b.low = 48.42;
  await applyBatch(sql, { bars, records: bars.length, bytes: 0 }, at(8));
  const fifteen = [...days.slice(-20), ...sessionsBetween(DAY, DAY)].flatMap((d) =>
    Array.from({ length: 6 }, (_, i) => bar("NWS", new Date(+d.openAt + i * 900_000), 49.5, 0.002, d.date === DAY ? 300 : 100, "15min")),
  );
  await applyBatch(sql, { bars: fifteen, records: 0, bytes: 0 }, at(11));
  await sql`insert into desk.sources (id, connector, name, tier) values ('ir', 'x', 'Issuer', 'primary')`;
  await sql`insert into desk.financial_facts select id, 'revenue_ttm', '2025-01-01', '2025-12-31', 1e9, 'USD', '10-K', 'a', '2026-02-01', ${start} from desk.issuers where name = 'Northwind Systems'`;
  const cfg = await currentConfig(sql, start);
  await refreshEligibility(sql, at(8), DEFAULTS, cfg.id);
  const [event] = (
    await applyBatch(
      sql,
      {
        documents: {
          ir: [
            {
              externalId: "1",
              title: "Northwind Systems awarded contract by Navy",
              excerpt: "Firm-fixed, committed contract worth $300 million over three years",
              url: "https://ir.example/1",
              publishedAt: at(10, 50),
              publishedDate: null,
              tz: "ET",
            },
          ],
        },
        records: 1,
        bytes: 0,
      },
      at(10, 51),
    )
  ).map(String) as [string];
  return { sql, drop, url, owner, cfg, event, quote, halts, step, pos };
}
