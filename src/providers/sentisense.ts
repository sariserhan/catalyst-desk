import { z } from "zod";
import type { Result } from "@/domain/results";
import { kindOf, readSummary, type Summary } from "@/domain/market";
import { actOf, runsIt, type Act, type CongressTrade } from "@/domain/trades";
import { ProviderError, type Fetched } from "./http";
import { parseJson, plain, safeLink } from "./parse";
import type { Batch, Context } from "./types";
/** Every call here costs one request of a monthly allowance. The caller must hold a quota reservation. */
type C = Pick<Context, "fetch" | "env">;
type Row = NonNullable<Batch["attention"]>[number];
const ask = (c: C, path: string, json?: unknown): Promise<Fetched> =>
  c.fetch(`https://app.sentisense.ai${path}`, { headers: { "X-SentiSense-API-Key": c.env.SENTISENSE_API_KEY! }, ...(json ? { json } : {}) });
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
  kind?: string | null;
}
export async function topStories(c: C): Promise<{ stories: TopStory[]; bytes: number }> {
  const r = await ask(c, "/api/v1/documents/stories?limit=50&filterHours=48"),
    d = parseJson(
      r.body,
      z.array(
        z.object({
          cluster: z.object({
            title: z.string(),
            clusterSize: z.number().nullish(),
            averageSentiment: z.number().nullish(),
            primaryEventType: z.string().nullish(),
          }),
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
      .slice(0, 40)
      .map((x) => ({
        title: plain(x.cluster.title, 240),
        kind: kindOf(x.cluster.primaryEventType),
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

export async function marketSummary(c: C): Promise<{ summary: Summary; bytes: number }> {
  const r = await ask(c, "/api/v1/market-summary"),
    d = parseJson(r.body, z.object({ lastUpdated: z.number(), headline: z.string(), expandedContent: z.string() }));
  return { bytes: r.bytes, summary: readSummary(plain(d.headline, 500), d.expandedContent.slice(0, 20_000), new Date(d.lastUpdated).toISOString()) };
}
export interface Bet {
  symbol: string;
  name: string;
  /** How far the price may move in five days, up or down, going by what options cost. */
  move: number | null;
  /** Bets on a fall for each bet on a rise. */
  falls: number | null;
  unusual: number;
  /** 0 is the calmest this stock's options have been in a year, 100 the most nervous. */
  nerves: number | null;
}
export interface Bets {
  day: string;
  falls: number | null;
  nerves: number | null;
  stocks: Bet[];
  funds: Bet[];
}
/** The free plan shows 25 stocks and 25 funds. Only what a reader can follow without trading options is kept. */
export async function optionBets(c: C): Promise<{ bets: Bets; bytes: number }> {
  const r = await ask(c, "/api/v1/options/overview"),
    row = z.object({
      ticker: z.string(),
      name: z.string().nullish(),
      pcVol: z.number().nullish(),
      ivRank1y: z.number().nullish(),
      expectedMove1s5d: z.number().nullish(),
      unusualCount: z.number().nullish(),
    }),
    d = parseJson(
      r.body,
      z.object({
        data: z.object({ asOf: day, marketPcVol: z.number().nullish(), medianIvRank: z.number().nullish(), rows: z.array(row), etfRows: z.array(row) }),
      }),
    ).data,
    bet = (x: z.infer<typeof row>): Bet => ({
      symbol: x.ticker,
      name: plain(x.name ?? "", 80),
      move: x.expectedMove1s5d ?? null,
      falls: x.pcVol ?? null,
      unusual: x.unusualCount ?? 0,
      nerves: x.ivRank1y == null ? null : Math.round(x.ivRank1y),
    });
  return {
    bytes: r.bytes,
    bets: {
      day: d.asOf,
      falls: d.marketPcVol ?? null,
      nerves: d.medianIvRank == null ? null : Math.round(d.medianIvRank),
      stocks: d.rows.slice(0, 25).map(bet),
      funds: d.etfRows.slice(0, 25).map(bet),
    },
  };
}
export interface Product {
  name: string;
  symbol: string | null;
  mentions: number;
  growth: number | null;
  tone: string | null;
}
export async function products(c: C): Promise<{ list: Product[]; bytes: number }> {
  const r = await ask(c, "/api/v1/trackers/trending-products"),
    d = parseJson(
      r.body,
      z.object({
        data: z.object({ rows: z.array(z.object({ name: z.string(), metrics: z.array(z.object({ label: z.string(), value: z.unknown() })) })) }),
      }),
    ).data;
  return {
    bytes: r.bytes,
    list: d.rows.slice(0, 40).flatMap((x) => {
      const get = (label: string) => x.metrics.find((m) => m.label === label)?.value,
        n = (label: string) => (typeof get(label) === "number" ? (get(label) as number) : null),
        s = (label: string) => (typeof get(label) === "string" ? (get(label) as string) : null),
        mentions = n("Mentions (7d)");
      return mentions === null
        ? []
        : [{ name: plain(x.name, 80), symbol: s("Stock"), mentions: Math.round(mentions), growth: n("Mention growth (7d)"), tone: s("Tone") }];
    }),
  };
}
export interface FedTone {
  week: string;
  /** From -1, worried about the economy, to 1. */
  value: number;
  mentions: number;
}
export async function fedTone(c: C): Promise<{ tone: FedTone; bytes: number }> {
  const r = await ask(c, "/api/v1/indexes/fed-sentiment"),
    d = parseJson(r.body, z.object({ asOf: day, value: z.number(), totalMentions: z.number().nullish() }));
  return { bytes: r.bytes, tone: { week: d.asOf, value: d.value, mentions: d.totalMentions ?? 0 } };
}
export interface Flow {
  symbol: string;
  name: string;
  shares: number;
  value: number;
  /** Investors that did not own any before. */
  fresh: number;
  hedge: number;
}
export interface Flows {
  quarter: string;
  into: Flow[];
  out: Flow[];
}
/** The free plan shows the five largest each way. */
export async function bigInvestors(c: C, quarter: string): Promise<{ flows: Flows; bytes: number }> {
  const r = await ask(c, `/api/v1/institutional/flows?reportDate=${quarter}`),
    row = z.object({
      ticker: z.string(),
      companyName: z.string().nullish(),
      netSharesChange: z.number(),
      newPositions: z.number().nullish(),
      hedgeFundNetChange: z.number().nullish(),
      dollarFlowUsd: z.number(),
    }),
    d = parseJson(r.body, z.object({ data: z.object({ inflows: z.array(row), outflows: z.array(row) }) })).data,
    flow = (x: z.infer<typeof row>): Flow => ({
      symbol: x.ticker,
      name: plain(x.companyName ?? "", 80),
      shares: x.netSharesChange,
      value: Math.round(x.dollarFlowUsd),
      fresh: x.newPositions ?? 0,
      hedge: x.hedgeFundNetChange ?? 0,
    });
  return { bytes: r.bytes, flows: { quarter, into: d.inflows.map(flow), out: d.outflows.map(flow) } };
}
export interface Post {
  url: string;
  by: string | null;
  at: string;
  tone: string | null;
  symbols: string[];
  topics: string[];
}
/**
 * The newest links from one place that name a listed company. Each reading replaces the last, so no archive builds up.
 * The service gives no text. On X the author is named only when it is a publication the service rates as reliable, never a private person.
 */
export async function placePosts(c: C, place: "X" | "REDDIT" | "SUBSTACK" | "YOUTUBE"): Promise<{ list: Post[]; bytes: number }> {
  const r = await ask(c, `/api/v1/documents/source/${place}?sort=latest&hours=${place === "SUBSTACK" ? 72 : 24}&limit=150`),
    entity = z.object({ ticker: z.string().nullish(), name: z.string().nullish(), entityType: z.string().nullish() }),
    d = parseJson(
      r.body,
      z.object({
        documents: z.array(
          document
            .omit({ sentiment: true })
            .extend({ averageSentiment: z.number().nullish(), reliability: z.number().nullish(), sentiment: z.array(entity).nullish() }),
        ),
      }),
    );
  return {
    bytes: r.bytes,
    list: d.documents
      .sort((a, b) => b.published - a.published)
      .flatMap((x): Post[] => {
        const url = safeLink(x.url),
          symbols = [...new Set((x.sentiment ?? []).flatMap((s) => s.ticker ?? []))].slice(0, 4),
          mean = x.averageSentiment;
        if (!url || !symbols.length) return [];
        return [
          {
            url,
            by: !x.sourceName || (place === "X" && (x.reliability ?? 0) < 0.8) ? null : plain(x.sourceName, 60),
            at: new Date(x.published * 1000).toISOString(),
            tone: mean == null ? null : mean > 0.15 ? "positive" : mean < -0.15 ? "negative" : "neutral",
            symbols,
            topics: [...new Set((x.sentiment ?? []).flatMap((s) => (s.ticker || !s.name || s.entityType === "PERSON" ? [] : plain(s.name, 40))))].slice(0, 3),
          },
        ];
      })
      .slice(0, 40),
  };
}

const some = z.number().nullish(),
  tidy = (x: number | null | undefined, digits: number) => (x == null || !Number.isFinite(x) ? null : +x.toFixed(digits)),
  share = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? null : +(x / 100).toFixed(5));
/** One line of the stock table. Percentages are shares of one, and scores run from about -50 to 50. */
export interface Quoted {
  symbol: string;
  price: number;
  change: number | null;
  cap: number | null;
  volume: number | null;
  /** Distance above the lowest price of the last year. */
  low: number | null;
  week: number | null;
  month: number | null;
  /** Fewer posts than the service wants for a steady score. */
  thin: boolean;
  grade: string | null;
  points: number | null;
  /** This stock's part of all the talk the service counts. */
  talk: number | null;
  trend: number[];
}
/** The 500 most valuable companies in one call, which is the most one answer may hold. */
export async function stockTable(c: C): Promise<{ list: Quoted[]; bytes: number }> {
  const r = await ask(c, "/api/v1/screener/execute", { plan: { universe: "STOCK", filters: [], sort: { fieldName: "MARKET_CAP", dir: "DESC" } }, limit: 500 }),
    row = z.object({
      ticker: z.string(),
      currentPrice: some,
      changePercent: some,
      marketCap: some,
      volume: some,
      pctOff52wLow: some,
      sentiSenseScore7D: some,
      sentiSenseScore1M: some,
      sentiSenseScore7DThinSample: z.boolean().nullish(),
      ratingLetter: z.string().max(3).nullish(),
      ratingScore: some,
      socialDominance: some,
      priceSparkline30D: z.array(z.number().nullable()).nullish(),
    });
  return {
    bytes: r.bytes,
    list: parseJson(r.body, z.object({ results: z.array(row) })).results.flatMap((x) =>
      x.currentPrice
        ? [
            {
              symbol: x.ticker,
              price: x.currentPrice,
              change: share(x.changePercent),
              cap: tidy(x.marketCap, 0),
              volume: tidy(x.volume, 0),
              low: share(x.pctOff52wLow),
              week: tidy(x.sentiSenseScore7D, 1),
              month: tidy(x.sentiSenseScore1M, 1),
              thin: x.sentiSenseScore7DThinSample === true,
              grade: x.ratingLetter ?? null,
              points: tidy(x.ratingScore, 0),
              talk: tidy(x.socialDominance, 6),
              trend: (x.priceSparkline30D ?? []).flatMap((v) => (v === null ? [] : [+v.toPrecision(5)])),
            },
          ]
        : [],
    ),
  };
}
export interface Basket {
  symbol: string;
  name: string;
  issuer: string;
  kind: string;
  follows: string;
  price: number;
  change: number | null;
  /** All the money inside. */
  size: number | null;
  /** Yearly cost, as a share of what is invested. */
  fee: number | null;
  /** How far analysts think the companies inside could rise in a year. */
  upside: number | null;
  score: number | null;
  covered: number | null;
  volume: number | null;
  holdings: number | null;
}
export async function fundTable(c: C): Promise<{ list: Basket[]; bytes: number }> {
  const r = await ask(c, "/api/v1/screener/etfs/execute", {
      plan: { universe: "ETF", filters: [], sort: { fieldName: "MARKET_CAP", dir: "DESC" } },
      limit: 500,
    }),
    row = z.object({
      ticker: z.string(),
      name: z.string(),
      issuer: z.string().nullish(),
      assetClass: z.string().nullish(),
      trackedIndex: z.string().nullish(),
      currentPrice: some,
      changePercent: some,
      marketCap: some,
      expenseRatio: some,
      weightedAnalystUpside: some,
      constituentsWeightedSentisense: some,
      weightCoveredPct: some,
      volume: some,
      holdingsCount: some,
    });
  return {
    bytes: r.bytes,
    list: parseJson(r.body, z.object({ results: z.array(row) })).results.flatMap((x) =>
      x.currentPrice
        ? [
            {
              symbol: x.ticker,
              name: plain(x.name, 80),
              issuer: plain(x.issuer ?? "", 40),
              kind: plain(x.assetClass ?? "", 30),
              follows: plain(x.trackedIndex ?? "", 100),
              price: x.currentPrice,
              change: share(x.changePercent),
              size: tidy(x.marketCap, 0),
              fee: share(x.expenseRatio),
              upside: share(x.weightedAnalystUpside),
              score: tidy(x.constituentsWeightedSentisense, 1),
              covered: share(x.weightCoveredPct),
              volume: tidy(x.volume, 0),
              holdings: tidy(x.holdingsCount, 0),
            },
          ]
        : [],
    ),
  };
}
/** Results already published. The free plan answers only for the week, Monday to Sunday, that `from` falls in. */
export async function published(c: C, from: string, to: string): Promise<{ list: Result[]; bytes: number }> {
  const r = await ask(c, `/api/v1/calendar/earnings?from=${from}&to=${to}`),
    row = z.object({
      ticker: z.string(),
      companyName: z.string().nullish(),
      earningsDate: day,
      earningsTime: z.string().nullish(),
      fiscalQuarter: z.string().nullish(),
      estimatedEps: some,
      actualEps: some,
    });
  return {
    bytes: r.bytes,
    list: parseJson(r.body, z.object({ data: z.object({ earnings: z.array(row) }) })).data.earnings.flatMap((x) =>
      x.actualEps == null || x.estimatedEps == null
        ? []
        : [
            {
              symbol: x.ticker,
              name: plain(x.companyName ?? "", 80),
              date: x.earningsDate,
              when: x.earningsTime === "before_open" ? ("before" as const) : x.earningsTime === "after_close" ? ("after" as const) : null,
              quarter: x.fiscalQuarter ? plain(x.fiscalQuarter, 12) : null,
              expected: x.estimatedEps,
              actual: x.actualEps,
            },
          ],
    ),
  };
}
