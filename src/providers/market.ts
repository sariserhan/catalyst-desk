import { createHash } from "node:crypto";
import { z } from "zod";
import { GAUGES } from "@/domain/economy";
import { FUNDS } from "@/domain/market";
import { addDays, etDate, settledSession } from "@/domain/time";
import { alpaca, alpacaKeys } from "./keyed";
import { ProviderError } from "./http";
import { parseJson, parseXml } from "./parse";
import type { Adapter } from "./types";
/** Prices for the market pages only. They are kept apart from the bars that decide what qualifies. */
export interface Now {
  /** The trading day the prices belong to. */
  day: string;
  list: { symbol: string; price: number; change: number; volume?: number }[];
}
const bar = z.object({ c: z.number(), t: z.string(), v: z.number().nullish() }).nullish(),
  snapshots = z.record(z.string(), z.object({ dailyBar: bar, prevDailyBar: bar }).nullable());
export function parseSnapshots(bodies: string[]): Now {
  const all = bodies.flatMap((b) => Object.entries(parseJson(b, snapshots))),
    day = etDate(new Date(Math.max(0, ...all.map(([, s]) => (s?.dailyBar ? Date.parse(s.dailyBar.t) : 0)))));
  return {
    day,
    // A stock that has not traded on that day would show an older move as if it were new.
    list: all.flatMap(([symbol, s]) =>
      s?.dailyBar && s.prevDailyBar && s.prevDailyBar.c > 0 && etDate(new Date(s.dailyBar.t)) === day
        ? [
            {
              symbol,
              price: s.dailyBar.c,
              change: Math.round((s.dailyBar.c / s.prevDailyBar.c - 1) * 1e5) / 1e5,
              ...(s.dailyBar.v ? { volume: s.dailyBar.v } : {}),
            },
          ]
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
  coverage: "The stocks and funds on the market pages, 15 minutes late",
  terms: "Paper account, data endpoints only",
  async run(c) {
    const settled = settledSession(c.now),
      // The names themselves would be a long text to store on every pass.
      names = createHash("sha256").update(c.symbols.join()).digest("base64url").slice(0, 16);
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
/** What the government pays on loans that make up for rising prices. */
export function parseReal(body: string): { date: string; ten: number }[] {
  const feed = parseXml(body).feed as { entry?: unknown } | undefined;
  if (!feed) throw new ProviderError("malformed", "no list of rates");
  return (feed.entry === undefined ? [] : [feed.entry].flat()).flatMap((e) => {
    const p = (e as { content?: { "m:properties"?: Record<string, unknown> } }).content?.["m:properties"] ?? {},
      get = (k: string) => {
        const v = p[k];
        return v && typeof v === "object" ? (v as Record<string, unknown>)["#text"] : v;
      },
      date = String(get("d:NEW_DATE") ?? "").slice(0, 10),
      ten = Number(get("d:TC_10YEAR") || NaN);
    return /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(ten) ? [{ date, ten }] : [];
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
      list: Yields[] = [],
      real: { date: string; ten: number }[] = [];
    let bytes = 0;
    for (const m of [before, month]) {
      const r = await c.fetch(
        `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month=${m.replace("-", "")}`,
      );
      bytes += r.bytes;
      list.push(...parseYields(r.body));
      const x = await c.fetch(
        `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_real_yield_curve&field_tdr_date_value_month=${m.replace("-", "")}`,
      );
      bytes += x.bytes;
      real.push(...parseReal(x.body));
    }
    list.sort((a, b) => a.date.localeCompare(b.date));
    real.sort((a, b) => a.date.localeCompare(b.date));
    return {
      lists: { ...(list.length ? { "economy:rates": list } : {}), ...(real.length ? { "economy:real": real } : {}) },
      bytes,
      records: list.length + real.length,
    };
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
  // Without a key the bureau answers 25 requests a day. Two readings use eighteen.
  everyS: 43_200,
  priority: 6,
  needs: [],
  coverage: "Prices, jobs, pay and factory hours, once a month",
  terms: "US government data, free to use",
  async run(c) {
    const lists: Record<string, Monthly[]> = {};
    let bytes = 0;
    for (const [key, series] of [
      ["economy:prices", "CUUR0000SA0"],
      ["economy:jobless", "LNS14000000"],
      ["economy:core", "CUUR0000SA0L1E"],
      ["economy:factory", "WPUFD4"],
      ["economy:jobs", "CES0000000001"],
      ["economy:pay", "CES0500000003"],
      ["economy:openings", "JTS000000000000000JOL"],
      ["economy:temps", "CES6056132001"],
      ["economy:hours", "CES3000000007"],
    ] as const) {
      const r = await c.fetch(`https://api.bls.gov/publicAPI/v1/timeseries/data/${series}`),
        list = parseMonthly(r.body);
      bytes += r.bytes;
      if (list.length) lists[key] = list;
    }
    return { lists, bytes, records: Object.keys(lists).length };
  },
};
interface Dated {
  date: string;
  value: number;
}
const amount = z.union([z.string(), z.number()]).transform(Number),
  effr = z.object({
    refRates: z.array(
      z.object({ effectiveDate: z.iso.date(), percentRate: z.number(), targetRateFrom: z.number().nullish(), targetRateTo: z.number().nullish() }),
    ),
  }),
  parked = z.object({ repo: z.object({ operations: z.array(z.object({ operationDate: z.iso.date(), totalAmtAccepted: z.number().nullish() })) }) }),
  soma = z.object({ soma: z.object({ summary: z.array(z.object({ asOfDate: z.iso.date(), total: amount })) }) }),
  cash = z.object({ data: z.array(z.object({ record_date: z.iso.date(), open_today_bal: amount })) });
/** Every list newest first, and amounts in billions of dollars. */
export const parseFed = (body: string) =>
  parseJson(body, effr)
    .refRates.flatMap((x) =>
      x.targetRateFrom == null || x.targetRateTo == null ? [] : [{ date: x.effectiveDate, rate: x.percentRate, low: x.targetRateFrom, high: x.targetRateTo }],
    )
    .sort((a, b) => b.date.localeCompare(a.date));
export function parseParked(body: string): Dated[] {
  const day = new Map<string, number>();
  // Some days hold a small test besides the real operation.
  for (const o of parseJson(body, parked).repo.operations) day.set(o.operationDate, (day.get(o.operationDate) ?? 0) + (o.totalAmtAccepted ?? 0));
  return [...day].map(([date, v]) => ({ date, value: +(v / 1e9).toFixed(2) })).sort((a, b) => b.date.localeCompare(a.date));
}
export const parseHoldings = (body: string): Dated[] =>
  parseJson(body, soma)
    .soma.summary.flatMap((x) => (x.total > 0 ? [{ date: x.asOfDate, value: +(x.total / 1e9).toFixed(1) }] : []))
    .sort((a, b) => b.date.localeCompare(a.date));
/** The government reports its account in millions. */
export const parseCash = (body: string): Dated[] =>
  parseJson(body, cash)
    .data.flatMap((x) => (x.open_today_bal > 0 ? [{ date: x.record_date, value: +(x.open_today_bal / 1e3).toFixed(1) }] : []))
    .sort((a, b) => b.date.localeCompare(a.date));
const money: Adapter = {
  id: "central_bank",
  label: "Central bank and government cash",
  everyS: 43_200,
  priority: 6,
  needs: [],
  coverage: "The central bank's rate, what it owns, cash parked with it, and the government's bank account",
  terms: "New York Fed and US Treasury data, free to use",
  async run(c) {
    const from = addDays(etDate(c.now), -45),
      lists: Record<string, unknown> = {},
      notes: string[] = [];
    let bytes = 0;
    for (const [key, url, parse, keep] of [
      ["economy:policy", "https://markets.newyorkfed.org/api/rates/unsecured/effr/last/250.json", parseFed, 250],
      ["economy:parked", `https://markets.newyorkfed.org/api/rp/reverserepo/propositions/search.json?startDate=${from}`, parseParked, 45],
      ["economy:holdings", "https://markets.newyorkfed.org/api/soma/summary.json", parseHoldings, 30],
      [
        "economy:cash",
        `https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/dts/operating_cash_balance?${new URLSearchParams({
          filter: `account_type:in:(Treasury General Account (TGA) Closing Balance),record_date:gte:${from}`,
          fields: "record_date,open_today_bal",
          sort: "-record_date",
          "page[size]": "100",
        })}`,
        parseCash,
        45,
      ],
    ] as const)
      try {
        const r = await c.fetch(url),
          list = parse(r.body).slice(0, keep);
        bytes += r.bytes;
        if (list.length) lists[key] = list;
      } catch (e) {
        // Two offices publish these. One that is down must not hide the other.
        if (!(e instanceof ProviderError)) throw e;
        notes.push(`${key.slice(8)}: ${e.message}`);
      }
    if (!Object.keys(lists).length) throw new ProviderError("network", notes.join("; "));
    return { lists, bytes, records: Object.keys(lists).length, notes };
  },
};
const bars = z.object({ bars: z.record(z.string(), z.array(z.object({ t: z.string(), c: z.number() })).nullable()).nullish() });
/** Closing prices on the days the first fund traded, oldest first. */
export function parseCloses(body: string, last: string): { days: string[]; close: Record<string, (number | null)[]> } {
  const got = parseJson(body, bars).bars ?? {},
    at = new Map(Object.entries(got).map(([s, list]) => [s, new Map((list ?? []).map((b) => [etDate(new Date(b.t)), b.c]))])),
    days = [...(at.get("SPY")?.keys() ?? [])].filter((d) => d <= last).sort();
  return { days, close: Object.fromEntries([...at].map(([s, m]) => [s, days.map((d) => m.get(d) ?? null)])) };
}
const gauges: Adapter = {
  id: "alpaca_gauges",
  label: "Alpaca prices for the Macro page",
  everyS: 21_600,
  priority: 6,
  needs: alpacaKeys,
  coverage: "Two months of closing prices of 13 funds",
  terms: "Paper account, data endpoints only",
  async run(c) {
    const r = await alpaca(
        c,
        `https://data.alpaca.markets/v2/stocks/bars?${new URLSearchParams({
          symbols: GAUGES.join(),
          timeframe: "1Day",
          start: `${addDays(etDate(c.now), -60)}T00:00:00Z`,
          end: new Date(+c.now - 16 * 60_000).toISOString(),
          feed: "sip",
          // Payouts are added back, because loan funds pay most of what they earn that way.
          adjustment: "all",
          limit: "10000",
        })}`,
      ),
      list = parseCloses(r.body, settledSession(c.now));
    return { lists: list.days.length ? { "economy:funds": list } : {}, bytes: r.bytes, records: list.days.length };
  },
};
export const MARKET_ADAPTERS = [now, rates, living, money, gauges];
