import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { applyBatch } from "@/engine/apply";
import { etInstant } from "@/domain/time";
import type { Fetcher } from "@/providers/http";
import { lookupsLeft } from "@/runner/quota";
import { tick } from "@/runner/tick";
import { etfs, known, lists, results, shown, stocks } from "@/server/market";
import { talkPage, talkStock, tradesPage } from "@/server/talk";
import type { Db } from "@/server/db";
import { envSchema } from "@/server/env";
import { testDatabase } from "./db";
/** Scarce free lookups: who goes first, and that no single day can spend the month. */
let sql: Db, drop: () => Promise<void>;
const NOW = etInstant("2026-12-22", 8, 5),
  SYMBOLS = Array.from({ length: 12 }, (_, i) => `TK${String.fromCharCode(65 + i)}`);
let asked: string[] = [],
  broken = false;
const reply = (value: unknown) => {
  const body = JSON.stringify(value);
  return { status: 200, body, bytes: body.length, headers: {}, notModified: false };
};
const fake: Fetcher = async (url) => {
  asked.push(url);
  if (url.includes("calendar/earnings"))
    return reply({
      data: {
        earnings: [
          { ticker: "TKA", earningsDate: "2026-12-17", earningsTime: "after_close", estimatedEps: 1, actualEps: 1.1 },
          { ticker: "TKB", earningsDate: "2026-12-30", estimatedEps: 1, actualEps: null },
        ],
      },
    });
  if (url.includes("/screener/etfs")) return reply({ results: [{ ticker: "FUND", name: "A Fund", currentPrice: 10, expenseRatio: 0.03 }] });
  if (url.includes("/screener/"))
    return reply({
      results: [
        { ticker: "TKA", currentPrice: 50, changePercent: 1.5, marketCap: 9e9, sentiSenseScore7D: 14.26, ratingLetter: "B", priceSparkline30D: [48, null, 50] },
        { ticker: "GONE", currentPrice: null },
        { ticker: "ELSE", currentPrice: 7 },
      ],
    });
  const at = Math.floor(+NOW / 1000),
    row = { ticker: "TKA", name: "Works", expectedMove1s5d: 0.05, pcVol: 0.4, unusualCount: 2, ivRank1y: 30 },
    flow = { ticker: "TKA", companyName: "Works", netSharesChange: 5, dollarFlowUsd: 500 },
    body = JSON.stringify(
      url.includes("/market-summary")
        ? { lastUpdated: +NOW, headline: "Quiet", expandedContent: "### What It Means\nCalm. [doc1](https://example.com/a)" }
        : url.includes("/options/overview")
          ? { data: { asOf: "2026-12-21", marketPcVol: 0.4, medianIvRank: 20, rows: [row], etfRows: [] } }
          : url.includes("trending-products")
            ? { data: { rows: [{ name: "Kettle", metrics: [{ label: "Mentions (7d)", value: 40 }] }] } }
            : url.includes("fed-sentiment")
              ? { asOf: "2026-12-21", value: -0.1, totalMentions: 9 }
              : url.includes("/institutional/flows")
                ? { data: { inflows: [flow], outflows: [] } }
                : url.includes("/documents/source/")
                  ? {
                      documents: [
                        { url: "https://x.com/a/9", source: "X", sourceName: "@someone", reliability: 0.3, published: at, sentiment: [{ ticker: "TKA" }] },
                      ],
                    }
                  : url.includes("/politicians/")
                    ? {
                        data: [
                          {
                            politicianName: "Pat",
                            ticker: "TKA",
                            assetType: "Stock",
                            transactionType: "PURCHASE",
                            transactionDate: "2026-12-01",
                            disclosureDate: "2026-12-20",
                          },
                        ],
                      }
                    : url.includes("/insider/trades/")
                      ? { data: [{ insiderName: "Robin", transactionCode: "P", transactionDate: "2026-12-18", filedDate: "2026-12-20", sharesTransacted: 5 }] }
                      : url.includes("/insider/cluster-buys")
                        ? { data: [{ ticker: "TKA", insiderCount: 4, totalValue: 9, firstBuyDate: "2026-12-01", lastBuyDate: "2026-12-18" }] }
                        : url.includes("/insider/activity")
                          ? { data: { buys: [], sells: [] } }
                          : url.includes("market-mood")
                            ? { market: { currentScore: 61.2, phase: "Optimism", weeklyChange: 4, history: [{ date: "2026-12-21", score: 57 }] }, sectors: {} }
                            : url.includes("/stories")
                              ? [
                                  {
                                    cluster: { title: "TKA is everywhere", clusterSize: 3, averageSentiment: 0.4 },
                                    tickers: ["TKA"],
                                    impactScore: 3,
                                    brokeAt: at,
                                  },
                                ]
                              : url.includes("sentiment-movers")
                                ? broken
                                  ? { changed: true }
                                  : {
                                      data: {
                                        rows: [
                                          {
                                            rowId: "TKB",
                                            metrics: [
                                              ["SentiSense Score (30d avg)", 5],
                                              ["7-day Score vs its 30-day average", 20],
                                              ["Mentions (7d)", 90],
                                            ].map(([label, value]) => ({ label, value })),
                                          },
                                        ],
                                      },
                                    }
                                : url.includes("/documents/ticker/")
                                  ? { documents: [{ url: "https://x.com/a/1", source: "X", published: at, sentiment: [] }] }
                                  : url.includes("sentisense")
                                    ? {
                                        data: {
                                          asOf: "2026-12-22",
                                          direction: "Neutral",
                                          mentions: 40,
                                          mentionsAvg30d: 8,
                                          bySource: [],
                                          scoreSparkline: [1, 2],
                                        },
                                      }
                                    : { ticker: url.split("/").at(-1), mentions: 3 },
    );
  return { status: 200, body, bytes: body.length, headers: {}, notModified: false };
};
const run = (now: Date, only: string[], keys = {}) =>
  tick(sql, {
    now,
    deadline: Date.now() + 40_000,
    env: envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true", ADANOS_API_KEY: "k", SENTISENSE_API_KEY: "k", ...keys }),
    fetch: fake,
    only,
  });
const symbolsAsked = () => [
    ...new Set(asked.filter((u) => !/\/(documents|insider|politicians|options|institutional)\//.test(u)).flatMap((u) => /TK[A-L]/.exec(u)?.[0] ?? [])),
  ],
  count = (part: string) => asked.filter((u) => u.includes(part)).length;
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  const before = new Date(+NOW - 86_400_000);
  await applyBatch(
    sql,
    {
      directory: SYMBOLS.map((symbol) => ({
        symbol,
        name: `${symbol} Works Common Stock`,
        exchange: "Nasdaq",
        securityType: "common" as const,
        bankrupt: false,
      })),
      records: 12,
      bytes: 0,
    },
    before,
  );
  // TKL is an unproven story; TKK is confirmed but pinned; the rest are confirmed and newer.
  await sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_public_at, first_detected_at, last_material_at)
    select issuer_id, 'contract', symbol, symbol, 'direct', case when symbol = 'TKL' then 'unverified' else 'confirmed' end, 'positive', ${before}, ${before}, ${before}::timestamptz + (case when symbol in ('TKK','TKL') then 0 else 60 end) * interval '1 second' from desk.instruments`;
  await sql`insert into desk.watchlist (instrument_id, bucket, reason, pinned, added_at) select id, 'pinned', 'x', true, ${before} from desk.instruments where symbol = 'TKK'`;
}, 60_000);
afterAll(() => drop?.());
beforeEach(() => void (asked = []));
it("asks SentiSense about unproven stories first, then pinned stocks, and never twice in a day", async () => {
  broken = true;
  expect((await run(NOW, ["sentisense"])).ran.sentisense).toBe("ok");
  // The market lists come with the first two stocks. A list in an unknown shape is noted and costs nobody their turn.
  expect([count("market-mood"), count("/stories"), count("sentiment-movers"), count("/sentiment")]).toEqual([1, 1, 1, 3]);
  expect(symbolsAsked().slice(0, 2)).toEqual(["TKL", "TKK"]);
  expect((await sql`select error from desk.connectors where id = 'sentisense'`)[0]!.error).toMatch(/schema changed/);
  await run(new Date(+NOW + 60_000), ["sentisense"]);
  expect(count("/sentiment")).toBe(3);
  broken = false;
  for (let h = 2; h < 11; h++) await run(new Date(+NOW + h * 3600_000), ["sentisense"]);
  expect(symbolsAsked()).toHaveLength(7);
  expect([count("market-mood"), count("/stories"), count("sentiment-movers"), count("/documents/ticker/")]).toEqual([2, 4, 1, 2]);
  // The market's insider and Congress lists once, and one stock: the pinned one.
  expect(asked.filter((u) => /insider|politicians/.test(u)).map((u) => u.split("/v1/")[1]!.split("?")[0])).toEqual([
    "insider/trades/TKK",
    "politicians/filings/TKK",
    "insider/activity",
    "insider/cluster-buys",
    "politicians/activity",
  ]);
  expect(
    ["/source/X", "/source/REDDIT", "/source/SUBSTACK", "/source/YOUTUBE", "/market-summary", "trending-products", "/options/", "fed-sentiment", "/flows"].map(
      count,
    ),
  ).toEqual([3, 3, 1, 1, 2, 1, 1, 1, 1]);
  expect(count("flows?reportDate=2026-09-30")).toBe(1);
  // Forty on the busiest day, so 23 trading days stay under the cap of 950.
  // First last week, to fill the page, and then the running one.
  expect(asked.filter((u) => u.includes("calendar/earnings")).map((u) => u.split("?")[1])).toEqual([
    "from=2026-12-14&to=2026-12-20",
    "from=2026-12-21&to=2026-12-27",
  ]);
  expect(["/screener/execute", "/screener/etfs", "calendar/earnings"].map(count)).toEqual([2, 1, 2]);
  expect(asked).toHaveLength(2 + 4 + 1 + 2 + 7 + 5 + 8 + 2 + 4 + 5);
  expect(await sql`select 1 from desk.attention where source_id = 'sentisense' and detail->>'usual' = '8'`).toHaveLength(7);
});
it("shows the loudest stocks beside what was proven, and never more than the clock allows", async () => {
  const now = new Date(+NOW + 11 * 3600_000),
    page = await talkPage(sql, now);
  expect(page.rows.loud).toHaveLength(7);
  expect(page.rows.loud.every((r) => r.times === 5)).toBe(true);
  expect(page.mood).toMatchObject({ score: 61 });
  expect(page.stories!.list[0]!.title).toBe("TKA is everywhere");
  const stage = Object.fromEntries((await talkPage(sql, now)).rows.loud.map((r) => [r.symbol, r.story?.stage]));
  expect(stage).toMatchObject({ TKK: "confirmed", TKL: "unverified" });
  const one = (await talkStock(sql, now, "TKL"))!;
  expect(one.stories).toHaveLength(1);
  expect(await talkStock(sql, now, "NOPE")).toBeNull();
  expect((await talkStock(sql, now, "TKK"))!.owners).toMatchObject({ insiders: [{ who: "Robin", act: "buy" }], congress: [{ who: "Pat", side: "buy" }] });
  const trades = await tradesPage(sql, now);
  expect(trades.together[0]).toMatchObject({ symbol: "TKA", people: 4 });
  expect(trades.congress).toHaveLength(1);
  expect(trades.company.get("TKA")!.story!.stage).toBe("confirmed");
  expect((await talkPage(sql, new Date(+NOW - 3600_000))).rows).toEqual({ loud: [], normal: [] });
});
it("keeps the new lists for the pages, and reads the slow ones once a week", async () => {
  const now = new Date(+NOW + 11 * 3600_000),
    l = await lists(sql, now, ["market:summary", "market:options", "market:flows", "economy:fed", "feed:x", "talk:stories"]);
  expect(l["market:summary"]!.value.parts).toEqual([{ title: "What It Means", lines: ["Calm."] }]);
  expect(l["market:options"]!.value.stocks[0]).toMatchObject({ symbol: "TKA", move: 0.05, unusual: 2 });
  expect(l["market:flows"]!.value.quarter).toBe("2026-09-30");
  // A private person's handle is not kept.
  expect(l["feed:x"]!.value[0]).toMatchObject({ by: null, symbols: ["TKA"] });
  expect((await known(sql, now, ["TKA", "NOPE"])).get("TKA")!.story!.stage).toBe("confirmed");
  expect(await lists(sql, new Date(+now + 11 * 86_400_000), ["market:summary"])).toEqual({});
  expect(await lists(sql, new Date(+NOW - 3600_000), ["market:summary"])).toEqual({});
  // Our own names and prices are laid over the service's list, and a company we do not follow has no page to open.
  await sql`insert into desk.settings values ('market:now', ${sql.json({ day: "2026-12-22", list: [{ symbol: "TKA", price: 51, change: 0.02 }] })}, ${now})`;
  const table = (await stocks(sql, now))!;
  expect(table.rows).toMatchObject([
    { symbol: "TKA", name: "TKA Works", price: 51, change: 0.02, week: 14.3, grade: "B", pinned: false, trend: [48, 50] },
    { symbol: "ELSE", name: "", id: null, price: 7, change: null },
  ]);
  expect(table.priced).toBe(1);
  expect((await etfs(sql, now))!.rows).toMatchObject([{ symbol: "FUND", fee: 0.0003, price: 10 }]);
  expect(await shown(sql)).toEqual(["TKA"]);
  expect(await results(sql, now)).toMatchObject([{ symbol: "TKA", verdict: "Beat", by: expect.closeTo(0.1), move: null, priced: false, known: true }]);
  await run(etInstant("2026-12-23", 11, 30), ["sentisense"]);
  expect([count("fed-sentiment"), count("/flows"), count("/options/")]).toEqual([0, 0, 1]);
});
it("leaves SentiSense alone at night, on holidays and without a key", async () => {
  await run(etInstant("2026-12-22", 21, 0), ["sentisense"]);
  await run(etInstant("2026-12-25", 11, 0), ["sentisense"]);
  await run(etInstant("2026-12-23", 11, 0), ["sentisense"], { SENTISENSE_API_KEY: "" });
  expect(asked).toEqual([]);
});
it("spreads X and Reddit lookups over the month, but still answers the owner", async () => {
  // The clock ran on in the tests above, so the story is made fresh again.
  await sql`update desk.events set stage = 'unverified' where title = 'TKL'`;
  await sql`insert into desk.jobs (dedupe_key, kind, payload, run_after) select 'recheck:' || id, 'recheck', jsonb_build_object('eventId', id), ${NOW} from desk.events`;
  for (let i = 0; i < 12; i++) await run(new Date(+NOW + i * 120_000), ["adanos"]);
  // 240 calls less two scans of both networks on 21 or 22 trading days leaves about 150, or two pairs a day.
  expect(symbolsAsked()).toEqual(["TKL", "TKK"]);
  expect(asked).toHaveLength(4);
  await sql`update desk.jobs set priority = 0 where payload->>'eventId' = (select id::text from desk.events where title = 'TKA')`;
  await run(new Date(+NOW + 24 * 60_000), ["adanos"]);
  expect(symbolsAsked()).toEqual(["TKL", "TKK", "TKA"]);
  // A day later the leftovers are too old to matter.
  await run(new Date(+NOW + 26 * 3600_000), ["adanos"]);
  expect(await sql`select 1 from desk.jobs where kind = 'recheck' and status = 'queued'`).toHaveLength(0);
});
it("offers nothing once only the scans' share remains", async () => {
  const o = { provider: "tight", now: NOW, windowEnd: new Date(+NOW + 31 * 86_400_000) };
  expect(await lookupsLeft(sql, { ...o, cap: 240 })).toBe(2);
  expect(await lookupsLeft(sql, { ...o, cap: 90 })).toBeLessThanOrEqual(1);
  expect(await lookupsLeft(sql, { ...o, cap: 80 })).toBe(0);
});
