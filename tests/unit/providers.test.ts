import { parseFeed } from "@/providers/parse";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { envSchema } from "@/server/env";
import { checkUrl, ProviderError, type Fetcher } from "@/providers/http";
import {
  adanos,
  parseMarketCap,
  KEYED_ADAPTERS,
  parseBars,
  parseCompanyFacts,
  filingText,
  mainFile,
  parseCurrentFilings,
  parseFinnhub,
  parseOwnership,
  parseQuotes,
  parseSam,
} from "@/providers/keyed";
import { boughtTogether, congress, insiderTotals, insiderTrades, marketMood, moodMovers, posts, sentisense, topStories } from "@/providers/sentisense";
import { talkOf } from "@/components/format";
import { FEEDS, leads, parseDirectory, parseHalts, PUBLIC_ADAPTERS, securityType, sponsorOf, trialChange } from "@/providers/public";
import type { Context } from "@/providers/types";
import { Throttle } from "@/runner/quota";
const fx = (f: string) => readFileSync(`tests/fixtures/${f}`, "utf8");
const ok = (body: string) => ({ status: 200, body, bytes: body.length, headers: {}, notModified: false });
const ctx = (fetch: Fetcher, o: Partial<Context> = {}): Context => ({
  fetch,
  env: envSchema.parse({
    SEC_USER_AGENT: "t a@b.co",
    ALPACA_API_KEY_ID: "k",
    ALPACA_API_SECRET_KEY: "s",
    ADANOS_API_KEY: "k",
    SENTISENSE_API_KEY: "k",
    FINNHUB_API_KEY: "k",
    SAM_GOV_API_KEY: "k",
  }),
  now: new Date("2026-12-24T15:00:00Z"),
  cursor: {},
  symbols: ["AAA"],
  ciks: [],
  watches: [{ issuerId: "ecog", name: "ECOG-ACRIN Cancer Research Group" }],
  deadline: Date.now() + 5000,
  ...o,
});
const adapter = (id: string) => [...PUBLIC_ADAPTERS, ...KEYED_ADAPTERS].find((a) => a.id === id)!;

describe("captured public responses", () => {
  it("halts, including resumption", () => {
    const h = parseHalts(fx("halts.xml"));
    expect(h).toHaveLength(8);
    expect(h[0]!.haltedAt.toISOString()).toBe("2026-12-24T17:41:15.000Z");
    expect(h[0]!.resumeAt?.toISOString()).toBe("2026-12-24T17:46:15.000Z");
  });
  it("directory types", () => {
    const rows = [...parseDirectory(fx("nasdaqlisted.txt"), "nasdaq"), ...parseDirectory(fx("otherlisted.txt"), "other")];
    expect(new Set(rows.map((r) => r.securityType)).size).toBeGreaterThan(2);
    expect(rows.some((r) => /test/i.test(r.name) && /TXSE/.test(r.name))).toBe(false);
    expect([
      securityType("X - Warrants", false),
      securityType("X American Depositary Shares", false),
      securityType("X Common Stock", false),
      securityType("X Something", false),
      securityType("X N.V. - New York Registry Shares", false),
      securityType("X Oyj - Warrants to purchase American Depositary Shares", false),
      securityType("X Limited - Class C-1 ADS (ADW)", false),
    ]).toEqual(["warrant", "adr", "common", "unknown", "adr", "warrant", "warrant"]);
  });
  it("takes a share type only from a clear statement", async () => {
    const row = (symbol: string, type: string) => ({ symbol, type, description: symbol }),
      body = JSON.stringify([
        row("V", "Common Stock"),
        row("WPC", "REIT"),
        row("TSM", "ADR"),
        row("ASML", "NY Reg Shrs"),
        row("HQH", "Closed-End Fund"),
        row("TVE", "PUBLIC"),
        row("CCZ", ""),
        row("NEW", "Something new"),
      ]);
    const asked: string[] = [],
      untyped = ["V", "WPC", "TSM", "ASML", "HQH", "TVE", "CCZ", "NEW", "GONE"],
      r = await adapter("finnhub_types").run(ctx(async (u) => (asked.push(String(u)), ok(body)), { untyped }));
    expect(asked).toHaveLength(3);
    expect(asked.join()).not.toContain("token");
    expect(Object.fromEntries(r.types!.map((t) => [t.symbol, t.type]))).toEqual({
      ...{ V: "common", WPC: "common", TSM: "adr", ASML: "adr", HQH: "fund" },
      ...{ TVE: null, CCZ: null, NEW: null, GONE: null },
    });
    await expect(adapter("finnhub_types").run(ctx(async () => ok("[]"), { untyped }))).rejects.toThrow("came back empty");
    expect((await adapter("finnhub_types").run(ctx(async () => ok(body), { untyped: [] }))).unchanged).toBe(true);
  });
  it("attention and trials", async () => {
    const a = await adapter("apewisdom").run(ctx(async () => ok(fx("apewisdom.json"))));
    expect(a.attention![0]).toMatchObject({ symbol: "SPY", mentions: 264, priorMentions: 257 });
    const t = await adapter("clinicaltrials").run(ctx(async () => ok(fx("trials.json"))));
    expect(t.documents!.clinicaltrials![0]).toMatchObject({ publishedAt: null, publishedDate: "2026-08-06", issuerIds: ["ecog"] });
    // Asked once a day, and never credited to a company that does not lead the study.
    expect((await adapter("clinicaltrials").run(ctx(async () => ok(fx("trials.json")), { cursor: t.cursor }))).records).toBe(0);
    expect((await adapter("clinicaltrials").run(ctx(async () => ok(fx("trials.json")), { watches: [{ issuerId: "x", name: "Acme" }] }))).records).toBe(0);
  });
  it("finds a company's trials under the name it registers them with", () => {
    expect(["AbbVie Inc.", "Moderna, Inc.", "Merck & Company, Inc.", "Eli Lilly and Company", "Johnson & Johnson"].map(sponsorOf)).toEqual([
      "abbvie",
      "ModernaTX",
      "Merck Sharp & Dohme",
      "eli lilly",
      "Janssen",
    ]);
    expect(leads("Merck Sharp & Dohme", "Merck Sharp & Dohme LLC")).toBe(true);
    expect(leads("Merck Sharp & Dohme", "Merck KGaA, Darmstadt, Germany")).toBe(false);
    expect(leads("eli lilly", "Verve Therapeutics, Inc., a wholly owned subsidiary of Eli Lilly and Company")).toBe(true);
    expect(leads("abbvie", "Vertex Pharmaceuticals Incorporated")).toBe(false);
  });
  it("says what changed in a trial, and ignores wording", () => {
    const at = (status: string, date: string, results: string) =>
      `Sponsor: Acme. Registry status: ${status}. Primary completion: ${date} (projected). Results posted: ${results}. Completion is not a result.`;
    const a = at("RECRUITING", "2027-03-31", "no");
    expect(trialChange(a, a.replace("Acme", "Acme Inc"), "Study")).toBeNull();
    expect(trialChange(a, at("TERMINATED", "2027-03-31", "no"), "Study")).toEqual({
      title: "Clinical trial update: status changed from recruiting to terminated. Study",
      direction: "negative",
    });
    expect(trialChange(a, at("ACTIVE_NOT_RECRUITING", "2027-09-30", "yes"), "Study")).toEqual({
      title:
        "Clinical trial update: results posted, status changed from recruiting to active not recruiting, main completion date moved from 2027-03-31 to 2027-09-30. Study",
      direction: "unknown",
    });
  });
});
describe("documented shapes", () => {
  it("SEC current filings and ownership codes", () => {
    const f = parseCurrentFilings(
      `<feed><entry><title>8-K - ACME CORP (0000012345) (Filer)</title><link rel="alternate" href="https://www.sec.gov/Archives/edgar/data/12345/x-index.htm"/><updated>2026-12-24T09:31:00-05:00</updated><id>urn:tag:sec.gov,2008:accession-number=0000012345-26-000001</id></entry></feed>`,
    );
    expect(f[0]).toMatchObject({ form: "8-K", cik: "0000012345", accession: "0000012345-26-000001" });
    const form = (code: string) =>
      parseOwnership(
        `<ownershipDocument><issuer><issuerCik>12345</issuerCik></issuer><reportingOwner><reportingOwnerId><rptOwnerName>DOE J</rptOwnerName></reportingOwnerId></reportingOwner><nonDerivativeTable><nonDerivativeTransaction><transactionDate><value>2026-12-22</value></transactionDate><transactionCoding><transactionCode>${code}</transactionCode></transactionCoding><transactionAmounts><transactionShares><value>100</value></transactionShares><transactionPricePerShare><value>10</value></transactionPricePerShare><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode></transactionAmounts></nonDerivativeTransaction></nonDerivativeTable></ownershipDocument>`,
      );
    expect([form("P").purchase, form("A").purchase, form("M").purchase]).toEqual([true, false, false]);
  });
  it("SEC facts, Alpaca, Finnhub and SAM.gov", () => {
    expect(
      parseCompanyFacts(
        JSON.stringify({
          cik: 1,
          facts: {
            "us-gaap": { Revenues: { units: { USD: [{ start: "2025-01-01", end: "2025-12-31", val: 5, form: "10-K", accn: "a", filed: "2026-02-01" }] } } },
          },
        }),
      )[0],
    ).toMatchObject({ concept: "revenue", filed: "2026-02-01" });
    expect(parseBars('{"bars":{"A":[{"t":"2026-12-23T05:00:00Z","o":1,"h":2,"l":1,"c":2,"v":9}]},"next_page_token":null}', "sip", "day").rows).toHaveLength(1);
    expect(parseQuotes('{"quotes":{"A":{"t":"2026-12-24T15:00:00Z","bp":0,"ap":2}}}')[0]).toMatchObject({ bid: null, ask: 2, feed: "iex" });
    expect(parseFinnhub('[{"id":1,"datetime":0,"headline":"h","url":"javascript:x"}]')[0]).toMatchObject({ publishedAt: null, url: null });
    const s = parseSam(
      JSON.stringify({
        totalRecords: 1,
        opportunitiesData: [
          { noticeId: "n", title: "Radar", type: "Award Notice", postedDate: "2026-12-23", award: { amount: "500", awardee: { name: "Acme" } } },
        ],
      }),
    )[0]!;
    expect(s.excerpt).toMatch(/obligated not stated/);
    expect(s.publishedAt).toBeNull();
  });
  it("keeps short extracts from X and Reddit without user names", async () => {
    const r = await adanos(
      ctx(async () =>
        ok(
          JSON.stringify({
            ticker: "TSLA",
            mentions: 5,
            top_tweets: [{ text_snippet: "@someone says $TSLA is up", author: "stockguru", likes: 9, created_at: "2026-12-24T10:00:00Z" }],
          }),
        ),
      ),
      "x",
      "TSLA",
    );
    expect(r.rows[0]!.detail.extracts).toEqual([{ text: "@… says $TSLA is up", where: "X", votes: 9, at: "2026-12-24T10:00:00.000Z" }]);
    expect(JSON.stringify(r.rows)).not.toMatch(/stockguru|someone/);
  });
  it("uses a market value only when it is stated in dollars", () => {
    expect(parseMarketCap('{"currency":"USD","marketCapitalization":12.5}')).toBe(12_500_000);
    expect(parseMarketCap('{"currency":"TWD","marketCapitalization":55624919}')).toBeNull();
    expect(parseMarketCap("{}")).toBeNull();
  });
  it("SentiSense keeps an unknown count unknown, and a stock it does not cover is not a failure", async () => {
    const seen: Record<string, string>[] = [],
      ask = (body: object) =>
        sentisense(
          ctx(async (_u, o) => {
            seen.push(o!.headers!);
            return ok(JSON.stringify(body));
          }),
          "AAPL",
        ),
      data = {
        asOf: "2026-08-02",
        direction: "Bullish",
        mentions: 1840,
        mentionsAvg30d: 1201.4,
        bySource: [{ source: "News", direction: "Bullish", mentionShare: 58, value: 0.18 }],
        scoreSparkline: [12.4, null, -3.2],
        drivers: [{ title: "Apple <b>wins</b>", tone: 0.8 }],
      };
    const r = await ask({ isPreview: false, data });
    expect(r.row).toMatchObject({
      source: "sentisense",
      mentions: 1840,
      detail: {
        usual: 1201,
        tone: "Bullish",
        shares: [{ where: "News", share: 58, tone: "Bullish" }],
        scores: [12, null, -3],
        headlines: [{ title: "Apple wins", tone: 0.8 }],
      },
    });
    expect(talkOf(r.row!.detail)).toBe(" (usually about 1201 a day; News 58%; tone mostly hopeful)");
    expect(talkOf({})).toBe("");
    expect((await ask({ data: { ...data, mentions: null } })).row).toBeNull();
    await expect(ask({ error: "changed" })).rejects.toBeInstanceOf(ProviderError);
    expect(Object.keys(seen[0]!)).toEqual(["X-SentiSense-API-Key"]);
    const missing = (status: number) =>
      sentisense(
        ctx(async () => {
          throw new ProviderError("http", "x", undefined, status);
        }),
        "ZZZ",
      );
    expect((await missing(404)).row).toBeNull();
    await expect(missing(500)).rejects.toThrow();
  });
  it("SentiSense mood, movers, stories and links keep only what the page needs", async () => {
    const urls: string[] = [],
      reply = (body: object) =>
        ctx(async (u) => {
          urls.push(u);
          return ok(JSON.stringify(body));
        });
    const at = Date.parse("2026-12-24T12:00:00Z") / 1000,
      doc = (o: object) => ({
        url: "https://x.com/someone/1",
        source: "X",
        sourceName: "@someone",
        published: at,
        sentiment: [{ ticker: "AAPL", sentiment: "NEGATIVE" }],
        ...o,
      });
    const links = await posts(
      reply({
        documents: [
          doc({}),
          doc({ url: "javascript:alert(1)" }),
          doc({ source: "MYSTERY" }),
          doc({ source: "NEWS", sourceName: null, url: "https://news.example/a", published: at + 60, sentiment: [] }),
          ...Array.from({ length: 9 }, (_, i) => doc({ source: "REDDIT", url: `https://reddit.com/${i}` })),
        ],
      }),
      "AAPL",
    );
    const kept = links.row!.detail.links as { where: string; by: string | null; tone: string | null }[];
    expect(kept[0]).toMatchObject({ where: "News", by: "news.example", tone: null });
    expect(kept.filter((l) => l.where === "Reddit")).toHaveLength(6);
    expect(kept.find((l) => l.where === "X")).toMatchObject({ by: null, tone: "negative" });
    expect(kept).toHaveLength(8);
    expect((await posts(reply({ documents: [] }), "AAPL")).row).toBeNull();
    const metric = (label: string, value: unknown) => ({ label, value });
    const movers = await moodMovers(
      reply({
        data: {
          asOf: "2026-12-24",
          rows: [
            {
              rowId: "NKE",
              metrics: [metric("SentiSense Score (30d avg)", 20.5), metric("7-day Score vs its 30-day average", -36.4), metric("Mentions (7d)", 1492)],
            },
            { rowId: "ZZZ", metrics: [metric("Mentions (7d)", 5)] },
          ],
        },
      }),
    );
    expect(movers.rows).toHaveLength(1);
    expect(movers.rows[0]).toMatchObject({ source: "sentisense:movers", symbol: "NKE", mentions: 1492, detail: { month: 21, week: -16 } });
    const mood = await marketMood(
      reply({
        market: { currentScore: 57.6, phase: "Optimism", weeklyChange: 17.8, history: [{ date: "2026-12-24", score: 57.6 }] },
        sectors: { Energy: { currentScore: 43.9, phase: "Anxiety" }, Utilities: { currentScore: 56.1, phase: "Optimism", weeklyChange: 2 } },
      }),
      new Date("2026-12-24T15:00:00Z"),
    );
    expect(mood.mood).toMatchObject({ score: 58, change: 18, sectors: [{ name: "Utilities" }, { name: "Energy", change: null }] });
    const story = (title: string, impactScore: number) => ({
      cluster: { title, clusterSize: 2, averageSentiment: 0.5 },
      tickers: ["MO"],
      impactScore,
      brokeAt: at,
    });
    expect((await topStories(reply([story("Small", 1), story("Big", 4)]))).stories.map((s) => s.title)).toEqual(["Big", "Small"]);
    await expect(topStories(reply({ changed: true }))).rejects.toBeInstanceOf(ProviderError);
    for (const u of urls) expect(() => checkUrl(u)).not.toThrow();
  });
  it("insider and Congress replies keep real trades and drop what is not one", async () => {
    const reply = (body: object) =>
      ctx(async (u) => {
        checkUrl(u);
        return ok(JSON.stringify(body));
      });
    const person = {
      politicianName: "Pat Example",
      chamber: "HOUSE",
      party: "Party A",
      state: "ZZ",
      ticker: "NVDA",
      assetType: "Stock",
      transactionDate: "2026-12-11",
      disclosureDate: "2026-12-23",
      amountMin: 1001,
      amountMax: 15000,
      owner: "",
    };
    const list = (
      await congress(
        reply({
          isPreview: true,
          data: [
            { ...person, transactionType: "SALE" },
            { ...person, transactionType: "PURCHASE", owner: "Spouse" },
            { ...person, transactionType: "EXCHANGE" },
            { ...person, transactionType: "PURCHASE", assetType: "Stock Option" },
            { ...person, transactionType: "PURCHASE", ticker: null },
          ],
        }),
      )
    ).list;
    expect(list).toHaveLength(2);
    expect(list[0]).toEqual({
      symbol: "NVDA",
      who: "Pat Example",
      seat: "House, Party A, ZZ",
      owner: null,
      side: "sell",
      low: 1001,
      high: 15000,
      traded: "2026-12-11",
      told: "2026-12-23",
    });
    expect(list[1]).toMatchObject({ side: "buy", owner: "Spouse" });
    const trade = {
      insiderName: "Robin",
      insiderTitle: "CFO",
      transactionDate: "2026-11-16",
      filedDate: "2026-11-18",
      sharesTransacted: 10,
      pricePerShare: 5,
      totalValue: 50.4,
    };
    const own = (
      await insiderTrades(
        reply({
          data: [
            { ...trade, transactionCode: "F", transactionType: "SELL" },
            { ...trade, transactionCode: "S", rule10b51: true },
          ],
        }),
        "ABBV",
      )
    ).list;
    expect(own.map((x) => [x.act, x.planned, x.value])).toEqual([
      ["tax", false, 50],
      ["sell", true, 50],
    ]);
    const sum = {
      ticker: "DAL",
      insiderCount: 1,
      tradeCount: 6,
      totalValue: 308416549,
      latestDate: "2026-12-18",
      latestInsider: "FUND",
      latestTitle: "10% Owner",
    };
    expect(await insiderTotals(reply({ data: { buys: [sum], sells: [] } }))).toMatchObject({ buys: [{ symbol: "DAL", runs: false, people: 1 }], sells: [] });
    expect(
      (await boughtTogether(reply({ data: [{ ticker: "MTDR", insiderCount: 9, totalValue: 1489158, firstBuyDate: "2026-12-01", lastBuyDate: "2026-12-18" }] })))
        .list,
    ).toEqual([{ symbol: "MTDR", people: 9, value: 1489158, first: "2026-12-01", last: "2026-12-18" }]);
    await expect(congress(reply({ data: "changed" }))).rejects.toBeInstanceOf(ProviderError);
  });
  it("Adanos sends its own key only", async () => {
    const seen: Record<string, string>[] = [];
    const r = await adanos(
      ctx(async (_u, o) => {
        seen.push(o!.headers!);
        return ok('[{"ticker":"TSLA","mentions":5}]');
      }),
      "x",
    );
    expect(r.rows[0]).toMatchObject({ symbol: "TSLA", rank: 1 });
    expect(Object.keys(seen[0]!)).toEqual(["X-API-Key"]);
  });
});
describe("failure", () => {
  it.each(["halts", "directory", "hackernews", "apewisdom", "clinicaltrials", "alpaca_quotes", "alpaca_calendar", "finnhub", "sam"])(
    "%s refuses an error page served as 200",
    (id) => expect(adapter(id).run(ctx(async () => ok("<html>Access Denied</html>")))).rejects.toBeInstanceOf(ProviderError),
  );
  it("one bad feed leaves the others working", async () => {
    const r = await adapter("announcements").run(
      ctx(async (u) => {
        if (u.includes("nasa")) throw new ProviderError("timeout", "x");
        return ok(fx("fed.xml"));
      }),
    );
    expect(r.notes).toEqual(["NASA news releases: timeout"]);
    expect(Object.keys(r.documents!)).toHaveLength(FEEDS.length - 1);
  });
  it("never requests more than 30 quotes", async () => {
    let url = "";
    await adapter("alpaca_quotes").run(
      ctx(
        async (u) => {
          url = u;
          return ok('{"quotes":{}}');
        },
        { symbols: Array.from({ length: 50 }, (_, i) => `S${i}`) },
      ),
    );
    expect(new URL(url).searchParams.get("symbols")!.split(",")).toHaveLength(30);
  });
  it("paces requests", async () => {
    let t = 0;
    const th = new Throttle(
      2,
      1000,
      () => t,
      async (ms) => {
        t += ms;
      },
    );
    for (let i = 0; i < 5; i++) await th.take();
    expect(t).toBeGreaterThanOrEqual(2000);
  });
});

it("allows a doctype quoted inside an article but not a real one", () => {
  const feed = (x: string) => `<rss><channel><item><title>A</title><guid>1</guid><description>${x}</description></item></channel></rss>`;
  expect(parseFeed(feed("<![CDATA[<!DOCTYPE html><p>Hello</p>]]>"))).toHaveLength(1);
  expect(() => parseFeed(`<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]>${feed("&a;")}`)).toThrow(/refused/);
});
describe("market screen", () => {
  const symbols = Array.from({ length: 700 }, (_, i) => `S${i}`),
    now = new Date("2026-12-24T18:40:00Z"),
    asked: { n: number; days: number }[] = [];
  const fetch: Fetcher = async (url) => {
    const q = new URL(String(url)).searchParams,
      list = q.get("symbols")!.split(","),
      days = Math.round((+new Date(q.get("end")!) - +new Date(q.get("start")!)) / 86_400_000);
    asked.push({ n: list.length, days });
    // Only every hundredth name trades enough to matter.
    const bars = Object.fromEntries(
      list.map((s) => [
        s,
        Array.from({ length: 20 }, (_, i) => ({
          t: new Date(+now - (21 - i) * 86_400_000).toISOString(),
          o: 50,
          h: 51,
          l: 49,
          c: 50,
          v: Number(s.slice(1)) % 100 ? 1_000 : 2_000_000,
        })),
      ]),
    );
    return ok(JSON.stringify({ bars, next_page_token: null }));
  };
  const run = (cursor: Record<string, unknown>, ms = 60_000) =>
    adapter("alpaca_universe").run(ctx(fetch, { symbols, now, cursor, deadline: Date.now() + ms, screen: { price: 10, dollarVolume: 50_000_000 } }));
  it("keeps liquid names, fetches long history once, and rests until the next day", async () => {
    const a = await run({});
    expect(new Set(a.bars!.map((b) => b.symbol)).size).toBe(7);
    expect(a.cursor).toMatchObject({ day: "2026-12-24", next: 700 });
    expect(a.againS).toBeUndefined();
    asked.length = 0;
    expect(await run(a.cursor!)).toMatchObject({ unchanged: true });
    expect(asked).toEqual([]);
    await run({ ...a.cursor, day: "2026-12-23" });
    expect(asked.every((x) => x.days === 35)).toBe(true);
  });
  it("stops before the deadline and continues from the same place", async () => {
    const b = await run({ day: "2026-12-24", next: 600, of: 700, kept: [] }, 1_000);
    expect(b).toMatchObject({ againS: 5, cursor: { next: 600 } });
    expect((await run(b.cursor!)).cursor).toMatchObject({ next: 700, kept: ["S600"] });
  });
  it("keeps what arrived, asks for less when the line is slow, and gives up only when nothing smaller is left", async () => {
    const slow =
        (most: number): Fetcher =>
        async (url) => {
          if (new URL(String(url)).searchParams.get("symbols")!.split(",").length > most) throw new ProviderError("timeout", "request timed out");
          return fetch(url);
        },
      go = (most: number, cursor: Record<string, unknown>) =>
        adapter("alpaca_universe").run(
          ctx(slow(most), { symbols, now, cursor, deadline: Date.now() + 60_000, screen: { price: 10, dollarVolume: 50_000_000 } }),
        );
    let c: Record<string, unknown> = {};
    const sizes: unknown[] = [];
    for (let i = 0; i < 2; i++) {
      const r = await go(60, c);
      expect(r).toMatchObject({ againS: 5, records: 0 });
      c = r.cursor!;
      sizes.push(c.size);
    }
    expect(sizes).toEqual([100, 50]);
    // Three requests of 50 pass, then it tries 100 again and falls back without losing its place.
    const r = await go(60, c);
    expect(r.cursor).toMatchObject({ next: 150, size: 50 });
    expect(new Set(r.bars!.map((b) => b.symbol))).toEqual(new Set(["S0", "S100"]));
    await expect(go(10, { ...c, size: 25 })).rejects.toMatchObject({ kind: "timeout" });
    // One request of three fails: the ones before it count.
    const one: Fetcher = async (url) => {
        if (String(url).includes("S200%2C")) throw new ProviderError("network", "connection failed");
        return fetch(url);
      },
      part = await adapter("alpaca_universe").run(
        ctx(one, { symbols, now, cursor: {}, deadline: Date.now() + 60_000, screen: { price: 10, dollarVolume: 50_000_000 } }),
      );
    expect(part.cursor).toMatchObject({ next: 200, kept: ["S0", "S100"] });
  });
  it("screens again the same day when many names join at once, but not for a few", async () => {
    const done = { day: "2026-12-24", next: 690, of: 690, kept: [] };
    expect((await run(done)).bars).toEqual([]);
    expect(new Set((await run({ ...done, next: 620, of: 620 })).bars!.map((b) => b.symbol)).size).toBe(7);
    // A place saved before the size of the list was kept with it.
    expect(new Set((await run({ day: "2026-12-24", next: 620, kept: [] })).bars!.map((b) => b.symbol)).size).toBe(7);
  });
});
it("intraday history is filled in steps, so one failure cannot lose it all", async () => {
  const spans: number[] = [],
    fetch: Fetcher = async (url) => {
      const q = new URL(String(url)).searchParams;
      spans.push(Math.round((+new Date(q.get("end")!) - +new Date(q.get("start")!)) / 86_400_000));
      return ok(JSON.stringify({ bars: {}, next_page_token: null }));
    },
    symbols = Array.from({ length: 60 }, (_, i) => `S${i}`),
    now = new Date("2026-12-23T18:00:00Z"),
    run = (cursor: Record<string, unknown>) => adapter("alpaca_intraday").run(ctx(fetch, { symbols, now, cursor, deadline: Date.now() + 30_000 }));
  const a = await run({});
  expect(a.againS).toBe(5);
  expect((a.cursor!.filled as string[]).length).toBe(40);
  const b = await run(a.cursor!);
  expect(b.againS).toBeUndefined();
  expect((b.cursor!.filled as string[]).length).toBe(60);
  spans.length = 0;
  await run(b.cursor!);
  expect(new Set(spans)).toEqual(new Set([3]));
});

it("reads Form 4 as data and every other filing as its own document, never its fee table", () => {
  expect(mainFile("4", ["x-index.html", "form4.xml"])).toEqual({ name: "form4.xml", ownership: true });
  expect(mainFile("4/A", ["form4.xml"])).toEqual({ name: "form4.xml", ownership: true });
  expect(mainFile("424B5", ["x-index.html", "exfilingfees.htm", "exfilingfees_htm.xml", "form424b5.htm"])).toEqual({ name: "form424b5.htm", ownership: false });
  expect(mainFile("424B2", ["ea1_ex-filingfees.htm", "ea1_ex-filingfees_htm.xml", "ea1_424b2.htm"])).toEqual({ name: "ea1_424b2.htm", ownership: false });
  expect(mainFile("424B2", ["R1.htm", "ex-filingfees.htm", "b424b2.htm"])).toEqual({ name: "b424b2.htm", ownership: false });
  expect(mainFile("S-1", ["dfnsex-fee.htm", "x_ex107.htm", "dfnsex10-61.htm", "dfns_s1.htm"])).toEqual({ name: "dfns_s1.htm", ownership: false });
  expect(mainFile("S-1", ["a_ex1-1.htm"]).name).toBe("a_ex1-1.htm");
  expect(mainFile("8-K", ["body.htm", "ex99-1.htm"])).toEqual({ name: "ex99-1.htm", ownership: false });
});

it("starts a current report at its first item and leaves other filings as they are", () => {
  const cover = `<p>UNITED STATES SECURITIES AND EXCHANGE COMMISSION ${"address ".repeat(300)}</p>`;
  expect(filingText("8-K", `${cover}<p>Item&#160;5.02 Departure of Directors. The chief executive resigned.</p>`)).toBe(
    "Item 5.02 Departure of Directors. The chief executive resigned.",
  );
  expect(filingText("8-K/A", "<p>No items at all</p>")).toBe("No items at all");
  expect(filingText("10-Q", "<p>Intro. Item 1.01 Risk</p>")).toBe("Intro. Item 1.01 Risk");
});

it("reads a stock's long daily history once, then only the days since", async () => {
  const spans: [number, number][] = [],
    symbols = Array.from({ length: 60 }, (_, i) => `S${i}`),
    run = (now: string, cursor: Record<string, unknown>, broken = false) =>
      adapter("alpaca_daily").run(
        ctx(
          async (url) => {
            const q = new URL(String(url)).searchParams,
              days = Math.round((+new Date(q.get("end")!) - +new Date(q.get("start")!)) / 86_400_000);
            if (broken && days === 150) throw new ProviderError("timeout", "request timed out");
            spans.push([q.get("symbols")!.split(",").length, days]);
            return ok(
              JSON.stringify({
                bars: Object.fromEntries(
                  q
                    .get("symbols")!
                    .split(",")
                    .map((s) => [s, [{ t: "2026-12-22T05:00:00Z", o: 5, h: 5, l: 5, c: 5, v: 5 }]]),
                ),
                next_page_token: null,
              }),
            );
          },
          { symbols, now: new Date(now), cursor, deadline: Date.now() + 30_000 },
        ),
      );
  const a = await run("2026-12-23T23:00:00Z", {});
  expect(a).toMatchObject({ againS: 5, cursor: { through: "2026-12-23" } });
  expect(spans).toEqual([
    [20, 150],
    [20, 150],
  ]);
  // A slow line delays the rest, but what came with it is kept.
  const cut = await run("2026-12-23T23:01:00Z", a.cursor!, true);
  expect(cut).toMatchObject({ records: 40, againS: 60 });
  expect(cut.cursor!.had).toHaveLength(40);
  const b = await run("2026-12-23T23:02:00Z", cut.cursor!);
  expect(b.againS).toBeUndefined();
  expect(b.cursor!.had).toHaveLength(60);
  spans.length = 0;
  await run("2026-12-28T23:00:00Z", b.cursor!);
  expect(new Set(spans.map((x) => x[1]))).toEqual(new Set([12]));
  spans.length = 0;
  await run("2027-04-28T23:00:00Z", b.cursor!);
  expect(new Set(spans.map((x) => x[1]))).toEqual(new Set([150]));
});
