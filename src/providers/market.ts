import { z } from "zod";
import { FUNDS } from "@/domain/market";
import { etDate, settledSession } from "@/domain/time";
import { alpaca, alpacaKeys } from "./keyed";
import { ProviderError } from "./http";
import { parseJson, parseXml } from "./parse";
import type { Adapter } from "./types";
/** Prices for the market pages only. They are kept apart from the bars that decide what qualifies. */
export interface Now {
  /** The trading day the prices belong to. */
  day: string;
  list: { symbol: string; price: number; change: number }[];
}
const bar = z.object({ c: z.number(), t: z.string() }).nullish(),
  snapshots = z.record(z.string(), z.object({ dailyBar: bar, prevDailyBar: bar }).nullable());
export function parseSnapshots(bodies: string[]): Now {
  const all = bodies.flatMap((b) => Object.entries(parseJson(b, snapshots))),
    day = etDate(new Date(Math.max(0, ...all.map(([, s]) => (s?.dailyBar ? Date.parse(s.dailyBar.t) : 0)))));
  return {
    day,
    // A stock that has not traded on that day would show an older move as if it were new.
    list: all.flatMap(([symbol, s]) =>
      s?.dailyBar && s.prevDailyBar && s.prevDailyBar.c > 0 && etDate(new Date(s.dailyBar.t)) === day
        ? [{ symbol, price: s.dailyBar.c, change: Math.round((s.dailyBar.c / s.prevDailyBar.c - 1) * 1e5) / 1e5 }]
        : [],
    ),
  };
}
const now: Adapter = {
  id: "alpaca_market",
  label: "Alpaca market overview",
  everyS: 900,
  priority: 4,
  needs: alpacaKeys,
  coverage: "The 100 largest companies and 28 funds, 15 minutes late",
  terms: "Paper account, data endpoints only",
  async run(c) {
    const settled = settledSession(c.now),
      names = c.symbols.join();
    // While the market is closed one reading of the final prices is enough, unless a company joined the list.
    if (!c.busy && c.cursor.done === settled && c.cursor.names === names) return { bytes: 0, records: 0, unchanged: true };
    if (!c.symbols.length) return { bytes: 0, records: 0, againS: 60 };
    const wanted = [...new Set([...FUNDS.map((f) => f.symbol), ...c.symbols])],
      bodies: string[] = [];
    let bytes = 0;
    for (let i = 0; i < wanted.length; i += 100) {
      const r = await alpaca(
        c,
        `https://data.alpaca.markets/v2/stocks/snapshots?${new URLSearchParams({ symbols: wanted.slice(i, i + 100).join(","), feed: "delayed_sip" })}`,
      );
      bodies.push(r.body);
      bytes += r.bytes;
    }
    const read = parseSnapshots(bodies);
    return { lists: read.list.length ? { "market:now": read } : {}, bytes, records: read.list.length, cursor: c.busy ? {} : { done: settled, names } };
  },
};
export interface Yields {
  date: string;
  short: number;
  two: number;
  ten: number;
}
export function parseYields(body: string): Yields[] {
  const feed = parseXml(body).feed as { entry?: unknown } | undefined;
  if (!feed) throw new ProviderError("malformed", "no list of rates");
  const entries = feed.entry === undefined ? [] : [feed.entry].flat();
  return entries.flatMap((e) => {
    const p = (e as { content?: { "m:properties"?: Record<string, unknown> } }).content?.["m:properties"] ?? {},
      get = (k: string) => {
        const v = p[k];
        return v && typeof v === "object" ? (v as Record<string, unknown>)["#text"] : v;
      },
      date = String(get("d:NEW_DATE") ?? "").slice(0, 10),
      [short, two, ten] = ["d:BC_3MONTH", "d:BC_2YEAR", "d:BC_10YEAR"].map((k) => Number(get(k) || NaN)) as [number, number, number];
    return /^\d{4}-\d\d-\d\d$/.test(date) && [short, two, ten].every(Number.isFinite) ? [{ date, short, two, ten }] : [];
  });
}
const rates: Adapter = {
  id: "treasury",
  label: "US Treasury interest rates",
  everyS: 21_600,
  priority: 6,
  needs: [],
  coverage: "What the US government pays to borrow, once each trading day",
  terms: "US government data, free to use",
  async run(c) {
    const today = etDate(c.now),
      month = today.slice(0, 7),
      before = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 0)).toISOString().slice(0, 7),
      list: Yields[] = [];
    let bytes = 0;
    for (const m of [before, month]) {
      const r = await c.fetch(
        `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month=${m.replace("-", "")}`,
      );
      bytes += r.bytes;
      list.push(...parseYields(r.body));
    }
    list.sort((a, b) => a.date.localeCompare(b.date));
    return { lists: list.length ? { "economy:rates": list } : {}, bytes, records: list.length };
  },
};
export interface Monthly {
  month: string;
  value: number;
}
const bls = z.object({
  status: z.string(),
  Results: z.object({ series: z.array(z.object({ data: z.array(z.object({ year: z.string(), period: z.string(), value: z.string() })) })) }),
});
/** Newest first. A month the bureau could not measure has a dash for a value and is left out. */
export function parseMonthly(body: string): Monthly[] {
  const d = parseJson(body, bls);
  if (d.status !== "REQUEST_SUCCEEDED") throw new ProviderError("http", "the bureau refused the request");
  return (d.Results.series[0]?.data ?? [])
    .flatMap((x) => {
      const value = Number(x.value);
      return /^M(0[1-9]|1[0-2])$/.test(x.period) && Number.isFinite(value) && x.value.trim() ? [{ month: `${x.year}-${x.period.slice(1)}`, value }] : [];
    })
    .sort((a, b) => b.month.localeCompare(a.month));
}
const living: Adapter = {
  id: "labor",
  label: "US prices and jobs",
  // Without a key the bureau answers 25 requests a day. Two readings use four.
  everyS: 43_200,
  priority: 6,
  needs: [],
  coverage: "Consumer prices and unemployment, once a month",
  terms: "US government data, free to use",
  async run(c) {
    const lists: Record<string, Monthly[]> = {};
    let bytes = 0;
    for (const [key, series] of [
      ["economy:prices", "CUUR0000SA0"],
      ["economy:jobless", "LNS14000000"],
    ] as const) {
      const r = await c.fetch(`https://api.bls.gov/publicAPI/v1/timeseries/data/${series}`),
        list = parseMonthly(r.body);
      bytes += r.bytes;
      if (list.length) lists[key] = list;
    }
    return { lists, bytes, records: Object.keys(lists).length };
  },
};
export const MARKET_ADAPTERS = [now, rates, living];
