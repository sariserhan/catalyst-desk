import { z } from "zod";
import { actOf, runsIt, type Act, type CongressTrade } from "@/domain/trades";
import { ProviderError, type Fetched } from "./http";
import { parseJson, plain, safeLink } from "./parse";
import type { Batch, Context } from "./types";
/** Every call here costs one request of a monthly allowance. The caller must hold a quota reservation. */
type C = Pick<Context, "fetch" | "env">;
type Row = NonNullable<Batch["attention"]>[number];
const ask = (c: C, path: string): Promise<Fetched> =>
  c.fetch(`https://app.sentisense.ai${path}`, { headers: { "X-SentiSense-API-Key": c.env.SENTISENSE_API_KEY! } });
const blank = { rank: null, upvotes: null, priorMentions: null, priorRank: null };
const talk = z.object({
  data: z.object({
    asOf: z.string().nullish(),
    direction: z.string().nullish(),
    mentions: z.number().nullish(),
    mentionsAvg30d: z.number().nullish(),
    sentisenseScoreAvg30d: z.number().nullish(),
    scoreSparkline: z.array(z.number().nullable()).nullish(),
    bySource: z.array(z.object({ source: z.string(), direction: z.string().nullish(), mentionShare: z.number().nullish() })).nullish(),
    drivers: z.array(z.object({ title: z.string(), tone: z.number().nullish() })).nullish(),
  }),
});
/** Null when the service has nothing for this stock, or no reading for today yet. An absent count is never taken as zero. */
export async function sentisense(c: C, symbol: string): Promise<{ row: Row | null; bytes: number }> {
  let r: Fetched;
  try {
    r = await ask(c, `/api/v1/stocks/${encodeURIComponent(symbol)}/sentiment`);
  } catch (e) {
    if (e instanceof ProviderError && e.status === 404) return { row: null, bytes: 0 };
    throw e;
  }
  const d = parseJson(r.body, talk).data;
  if (d.mentions == null) return { row: null, bytes: r.bytes };
  return {
    bytes: r.bytes,
    row: {
      ...blank,
      source: "sentisense",
      symbol,
      mentions: Math.round(d.mentions),
      detail: {
        asOf: d.asOf ?? null,
        usual: d.mentionsAvg30d == null ? null : Math.round(d.mentionsAvg30d),
        tone: d.direction ?? null,
        score: d.sentisenseScoreAvg30d == null ? null : Math.round(d.sentisenseScoreAvg30d),
        // One score a day for about a month, oldest first.
        scores: (d.scoreSparkline ?? []).slice(-31).map((x) => (x === null ? null : Math.round(x))),
        shares: (d.bySource ?? []).flatMap((s) => (s.mentionShare == null ? [] : [{ where: s.source, share: s.mentionShare, tone: s.direction ?? null }])),
        headlines: (d.drivers ?? []).slice(0, 3).map((x) => ({ title: plain(x.title, 200), tone: x.tone ?? null })),
      },
    },
  };
}
const board = z.object({
  data: z.object({
    asOf: z.string().nullish(),
    rows: z.array(z.object({ rowId: z.string(), category: z.string().nullish(), metrics: z.array(z.object({ label: z.string(), value: z.unknown() })) })),
  }),
});
/** Stocks whose mood this week is furthest from their own month. The count covers seven days, so it is stored apart from the daily one. */
export async function moodMovers(c: C): Promise<{ rows: Row[]; bytes: number }> {
  const r = await ask(c, "/api/v1/trackers/sentiment-movers"),
    d = parseJson(r.body, board).data;
  return {
    bytes: r.bytes,
    rows: d.rows.flatMap((x) => {
      const get = (label: string) => {
          const v = x.metrics.find((m) => m.label === label)?.value;
          return typeof v === "number" ? v : null;
        },
        month = get("SentiSense Score (30d avg)"),
        change = get("7-day Score vs its 30-day average"),
        mentions = get("Mentions (7d)");
      return month === null || change === null || mentions === null
        ? []
        : [
            {
              ...blank,
              source: "sentisense:movers",
              symbol: x.rowId,
              mentions: Math.round(mentions),
              detail: { asOf: d.asOf ?? null, month: Math.round(month), week: Math.round(month + change) },
            },
          ];
    }),
  };
}
const document = z.object({
  url: z.string().nullish(),
  source: z.string(),
  sourceName: z.string().nullish(),
  published: z.number(),
  sentiment: z.array(z.object({ ticker: z.string().nullish(), sentiment: z.string().nullish() })).nullish(),
});
export const PLACES: Record<string, string> = { X: "X", REDDIT: "Reddit", NEWS: "News", YOUTUBE: "YouTube", SUBSTACK: "Substack" };
/** Links to the newest posts and articles, a few from each place. The service gives no text, and personal handles are not kept. */
export async function posts(c: C, symbol: string): Promise<{ row: Row | null; bytes: number }> {
  let r: Fetched;
  try {
    r = await ask(c, `/api/v1/documents/ticker/${encodeURIComponent(symbol)}?days=2&limit=200`);
  } catch (e) {
    if (e instanceof ProviderError && e.status === 404) return { row: null, bytes: 0 };
    throw e;
  }
  const d = parseJson(r.body, z.object({ documents: z.array(document) })),
    taken: Record<string, number> = {},
    links = d.documents
      .sort((a, b) => b.published - a.published)
      .flatMap((x) => {
        const url = safeLink(x.url),
          where = PLACES[x.source];
        if (!url || !where || (taken[where] = (taken[where] ?? 0) + 1) > 6) return [];
        const by = where === "X" || where === "Reddit" ? null : plain(x.sourceName ?? new URL(url).hostname, 60);
        return [
          {
            url,
            where,
            by,
            at: new Date(x.published * 1000).toISOString(),
            tone: x.sentiment?.find((s) => s.ticker === symbol)?.sentiment?.toLowerCase() ?? null,
          },
        ];
      });
  return { bytes: r.bytes, row: links.length ? { ...blank, source: "sentisense:posts", symbol, mentions: null, detail: { links } } : null };
}
const level = z.object({ currentScore: z.number(), phase: z.string(), weeklyChange: z.number().nullish() });
const mood = z.object({
  market: level.extend({ history: z.array(z.object({ date: z.string(), score: z.number() })) }),
  sectors: z.record(z.string(), level).nullish(),
});
export interface MarketMood {
  at: string;
  score: number;
  change: number | null;
  history: { date: string; score: number }[];
  sectors: { name: string; score: number; change: number | null }[];
}
/** 0 is fear, 100 is greed, for the market as a whole and for each industry. */
export async function marketMood(c: C, now: Date): Promise<{ mood: MarketMood; bytes: number }> {
  const r = await ask(c, "/api/v2/market-mood?days=30"),
    d = parseJson(r.body, mood),
    round = (x: number | null | undefined) => (x == null ? null : Math.round(x));
  return {
    bytes: r.bytes,
    mood: {
      at: now.toISOString(),
      score: Math.round(d.market.currentScore),
      change: round(d.market.weeklyChange),
      history: d.market.history.slice(-31).map((x) => ({ date: x.date.slice(0, 10), score: Math.round(x.score) })),
      sectors: Object.entries(d.sectors ?? {})
        .map(([name, s]) => ({ name: plain(name, 60), score: Math.round(s.currentScore), change: round(s.weeklyChange) }))
        .sort((a, b) => b.score - a.score),
    },
  };
}
export interface TopStory {
  title: string;
  symbols: string[];
  tone: number | null;
  /** How many separate reports were grouped into this story. */
  size: number;
  at: string;
}
export async function topStories(c: C): Promise<{ stories: TopStory[]; bytes: number }> {
  const r = await ask(c, "/api/v1/documents/stories?limit=30&filterHours=36"),
    d = parseJson(
      r.body,
      z.array(
        z.object({
          cluster: z.object({ title: z.string(), clusterSize: z.number().nullish(), averageSentiment: z.number().nullish() }),
          tickers: z.array(z.string()).nullish(),
          impactScore: z.number().nullish(),
          brokeAt: z.number(),
        }),
      ),
    );
  return {
    bytes: r.bytes,
    stories: d
      .sort((a, b) => (b.impactScore ?? 0) - (a.impactScore ?? 0))
      .slice(0, 12)
      .map((x) => ({
        title: plain(x.cluster.title, 240),
        symbols: (x.tickers ?? []).slice(0, 4),
        tone: x.cluster.averageSentiment ?? null,
        size: x.cluster.clusterSize ?? 1,
        at: new Date(x.brokeAt * 1000).toISOString(),
      })),
  };
}

export interface InsiderTotal {
  symbol: string;
  people: number;
  trades: number;
  value: number;
  last: string;
  who: string;
  title: string;
  runs: boolean;
}
export interface Together {
  symbol: string;
  people: number;
  value: number;
  first: string;
  last: string;
}
const day = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}/)
    .transform((x) => x.slice(0, 10)),
  total = z.object({
    ticker: z.string(),
    insiderCount: z.number(),
    tradeCount: z.number(),
    totalValue: z.number(),
    latestDate: day,
    latestInsider: z.string().nullish(),
    latestTitle: z.string().nullish(),
  });
const toTotal = (x: z.infer<typeof total>): InsiderTotal => ({
  symbol: x.ticker,
  people: x.insiderCount,
  trades: x.tradeCount,
  value: Math.round(x.totalValue),
  last: x.latestDate,
  who: plain(x.latestInsider ?? "", 80),
  title: plain(x.latestTitle ?? "", 80),
  runs: runsIt(x.latestTitle),
});
/** The free plan shows the five largest buys and sells of the last 30 days. */
export async function insiderTotals(c: C): Promise<{ buys: InsiderTotal[]; sells: InsiderTotal[]; bytes: number }> {
  const r = await ask(c, "/api/v1/insider/activity?lookbackDays=30"),
    d = parseJson(r.body, z.object({ data: z.object({ buys: z.array(total), sells: z.array(total) }) })).data;
  return { bytes: r.bytes, buys: d.buys.map(toTotal), sells: d.sells.map(toTotal) };
}
/** Companies where several insiders bought in the same month. */
export async function boughtTogether(c: C): Promise<{ list: Together[]; bytes: number }> {
  const r = await ask(c, "/api/v1/insider/cluster-buys?lookbackDays=30"),
    row = z.object({ ticker: z.string(), insiderCount: z.number(), totalValue: z.number(), firstBuyDate: day, lastBuyDate: day }),
    d = parseJson(r.body, z.object({ data: z.array(row) })).data;
  return {
    bytes: r.bytes,
    list: d.map((x) => ({ symbol: x.ticker, people: x.insiderCount, value: Math.round(x.totalValue), first: x.firstBuyDate, last: x.lastBuyDate })),
  };
}
const member = z.object({
  data: z.array(
    z.object({
      politicianName: z.string(),
      chamber: z.string().nullish(),
      party: z.string().nullish(),
      state: z.string().nullish(),
      ticker: z.string().nullish(),
      assetType: z.string().nullish(),
      transactionType: z.string(),
      transactionDate: day,
      disclosureDate: day,
      amountMin: z.number().nullish(),
      amountMax: z.number().nullish(),
      owner: z.string().nullish(),
    }),
  ),
});
/** The newest disclosures, for the whole market or one stock. Only plain purchases and sales of shares are kept. */
export async function congress(c: C, symbol?: string): Promise<{ list: CongressTrade[]; bytes: number }> {
  let r: Fetched;
  try {
    r = await ask(c, symbol ? `/api/v1/politicians/filings/${encodeURIComponent(symbol)}?lookbackDays=180` : "/api/v1/politicians/activity?lookbackDays=60");
  } catch (e) {
    if (symbol && e instanceof ProviderError && e.status === 404) return { list: [], bytes: 0 };
    throw e;
  }
  const chamber: Record<string, string> = { HOUSE: "House", SENATE: "Senate" };
  return {
    bytes: r.bytes,
    list: parseJson(r.body, member).data.flatMap((x) => {
      const side = /^purchase/i.test(x.transactionType) ? "buy" : /^sale/i.test(x.transactionType) ? "sell" : null;
      if (!side || !x.ticker || (x.assetType && !/^stock$/i.test(x.assetType))) return [];
      return [
        {
          symbol: x.ticker,
          who: plain(x.politicianName, 80),
          seat: [chamber[x.chamber ?? ""], x.party, x.state].filter(Boolean).join(", "),
          owner: x.owner ? plain(x.owner, 20) : null,
          side,
          low: x.amountMin ?? null,
          high: x.amountMax ?? null,
          traded: x.transactionDate,
          told: x.disclosureDate,
        } satisfies CongressTrade,
      ];
    }),
  };
}
export interface InsiderTrade {
  who: string;
  title: string;
  act: Act;
  shares: number;
  price: number | null;
  value: number | null;
  /** Arranged long before, so the date says nothing about today. */
  planned: boolean;
  on: string;
  told: string;
}
export async function insiderTrades(c: C, symbol: string): Promise<{ list: InsiderTrade[]; bytes: number }> {
  let r: Fetched;
  try {
    r = await ask(c, `/api/v1/insider/trades/${encodeURIComponent(symbol)}?lookbackDays=90`);
  } catch (e) {
    if (e instanceof ProviderError && e.status === 404) return { list: [], bytes: 0 };
    throw e;
  }
  const row = z.object({
    insiderName: z.string(),
    insiderTitle: z.string().nullish(),
    transactionCode: z.string().nullish(),
    transactionDate: day,
    filedDate: day,
    sharesTransacted: z.number(),
    pricePerShare: z.number().nullish(),
    totalValue: z.number().nullish(),
    rule10b51: z.boolean().nullish(),
  });
  return {
    bytes: r.bytes,
    list: parseJson(r.body, z.object({ data: z.array(row) }))
      .data.slice(0, 12)
      .map((x) => ({
        who: plain(x.insiderName, 80),
        title: plain(x.insiderTitle ?? "", 80),
        act: actOf(x.transactionCode),
        shares: x.sharesTransacted,
        price: x.pricePerShare ?? null,
        value: x.totalValue == null ? null : Math.round(x.totalValue),
        planned: x.rule10b51 === true,
        on: x.transactionDate,
        told: x.filedDate,
      })),
  };
}
