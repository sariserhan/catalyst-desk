import { gatherResults, type Result } from "@/domain/results";
import { z } from "zod";
import { addDays, etDate, etInstant, settledSession } from "@/domain/time";
import type { DocumentInput } from "@/engine/ingest";
import { Throttle } from "@/runner/quota";
import { ProviderError, type Fetched } from "./http";
import { parseFeed, parseJson, parseXml, plain, safeLink } from "./parse";
import type { ActionRow, Adapter, BarRow, Batch, Context, EarningsRow, FactRow, QuoteRow } from "./types";

// --- SEC EDGAR ---
const secPace = new Throttle(2, 1_000);
const sec = async (c: Context, url: string, maxBytes?: number, timeoutMs?: number): Promise<Fetched> => {
  await secPace.take();
  return c.fetch(url, { headers: { "user-agent": c.env.SEC_USER_AGENT! }, maxBytes, timeoutMs });
};
const FORMS = /^(8-K|4|SC 13[DG]|SCHEDULE 13[DG]|S-3|S-1|424B\d|10-Q|10-K)(\/A)?$/;
export function parseCurrentFilings(body: string) {
  return parseFeed(body).flatMap((i) => {
    const t = /^(\S+(?: 13[DG])?(?:\/A)?) - (.+?) \((\d{10})\) \((Filer|Subject|Issuer|Reporting|Filed by)\)/.exec(i.title),
      a = /accession-number=([\d-]{20})/.exec(i.id);
    return t && a ? [{ form: t[1]!, company: t[2]!, cik: t[3]!, role: t[4]!, accession: a[1]!, url: i.url, at: i.publishedAt }] : [];
  });
}
/**
 * The file worth reading in a filing. Only Form 4 itself is read as data: prospectuses (424B) also begin with a 4 and can carry a table of fees in
 * the same format, which says nothing about the offering. R1.htm and the like are copies of such tables made by the SEC.
 */
export function mainFile(form: string, all: string[]): { name: string | undefined; ownership: boolean } {
  const names = all.filter((n) => !/filing-?fees|ex[-_]?(?:fees?|107)\b|^R\d+\.html?$/i.test(n)),
    xml = /^4(\/A)?$/.test(form) ? names.find((n) => /\.xml$/i.test(n)) : undefined,
    pages = names.filter((n) => /\.html?$/i.test(n) && !/index/i.test(n));
  return {
    name: xml ?? names.find((n) => /ex[-_]?99.*\.html?$/i.test(n)) ?? pages.find((n) => !/ex[-_]?\d/i.test(n)) ?? pages[0],
    ownership: !!xml,
  };
}
/** The start of a filing in plain words. A current report opens with a page of addresses and check boxes, so its text begins at the first item. */
export function filingText(form: string, body: string): string {
  if (!form.startsWith("8-K")) return plain(body, 1200);
  const all = plain(body, 40_000),
    at = all.search(/\bItem\s+\d\.\d\d\b/i);
  return all.slice(Math.max(0, at), Math.max(0, at) + 1200);
}
/** Every transaction keeps its own code. Derivative rows and grants never become purchases. */
export function parseOwnership(body: string) {
  const d = (parseXml(body) as { ownershipDocument?: Record<string, any> }).ownershipDocument;
  if (!d?.issuer) throw new ProviderError("malformed", "ownership form changed");
  const val = (x: any) => plain(x?.value ?? x, 200),
    rows = [d.nonDerivativeTable?.nonDerivativeTransaction ?? []].flat(),
    derived = [d.derivativeTable?.derivativeTransaction ?? []].flat();
  const tx = rows.map((t: any) => ({
    code: val(t.transactionCoding?.transactionCode),
    date: val(t.transactionDate),
    shares: Number(val(t.transactionAmounts?.transactionShares)) || 0,
    price: Number(val(t.transactionAmounts?.transactionPricePerShare)) || 0,
    acquired: val(t.transactionAmounts?.transactionAcquiredDisposedCode) === "A",
  }));
  const owner = [d.reportingOwner].flat()[0];
  return {
    cik: val(d.issuer.issuerCik).padStart(10, "0"),
    owner: val(owner?.reportingOwnerId?.rptOwnerName),
    transactions: tx,
    derivatives: derived.map((t: any) => ({ code: val(t.transactionCoding?.transactionCode), title: val(t.securityTitle), date: val(t.transactionDate) })),
    footnotes: [d.footnotes?.footnote ?? []].flat().map((f: any) => plain(f, 400)),
    purchase: tx.some((t) => t.code === "P" && t.acquired) && !tx.some((t) => t.code === "S"),
  };
}
const CONCEPTS: Record<string, string> = {
  RevenueFromContractWithCustomerExcludingAssessedTax: "revenue",
  Revenues: "revenue",
  CashAndCashEquivalentsAtCarryingValue: "cash",
  LongTermDebt: "debt",
  EntityCommonStockSharesOutstanding: "shares",
};
const factsSchema = z.object({
  cik: z.union([z.number(), z.string()]),
  facts: z.record(
    z.string(),
    z.record(
      z.string(),
      z.object({
        units: z.record(
          z.string(),
          z.array(z.object({ start: z.string().optional(), end: z.string(), val: z.number(), form: z.string(), accn: z.string(), filed: z.string() })),
        ),
      }),
    ),
  ),
});
export function parseCompanyFacts(body: string): FactRow[] {
  const d = parseJson(body, factsSchema),
    cik = String(d.cik).padStart(10, "0");
  return Object.values(d.facts).flatMap((ns) =>
    Object.entries(ns).flatMap(([k, v]) =>
      CONCEPTS[k]
        ? Object.entries(v.units).flatMap(([unit, xs]) =>
            xs
              .filter((x) => /^10-[KQ]/.test(x.form))
              .slice(-16)
              .map((x) => ({
                cik,
                concept: CONCEPTS[k]!,
                start: x.start ?? null,
                end: x.end,
                value: x.val,
                unit,
                form: x.form,
                accession: x.accn,
                filed: x.filed,
              })),
          )
        : [],
    ),
  );
}
const index = z.object({ directory: z.object({ item: z.array(z.object({ name: z.string(), type: z.string().optional() })) }) });
const mapSchema = z.object({ fields: z.array(z.string()), data: z.array(z.array(z.union([z.string(), z.number(), z.null()]))) });
export function parseCikMap(body: string) {
  const d = parseJson(body, mapSchema),
    at = (n: string) => d.fields.indexOf(n),
    c = at("cik"),
    t = at("ticker"),
    n = at("name");
  if (c < 0 || t < 0 || n < 0) throw new ProviderError("malformed", "issuer map columns changed");
  return d.data.map((r) => ({ cik: String(r[c]).padStart(10, "0"), symbol: String(r[t]).replace("-", "."), name: String(r[n]) }));
}
const secMap: Adapter = {
  id: "sec_map",
  label: "SEC issuer map",
  everyS: 86_400,
  priority: 4,
  needs: ["SEC_USER_AGENT"],
  coverage: "Ticker to CIK for exchange-listed filers",
  terms: "Public file",
  async run(c) {
    const r = await sec(c, "https://www.sec.gov/files/company_tickers_exchange.json"),
      ciks = parseCikMap(r.body);
    return { ciks, bytes: r.bytes, records: ciks.length };
  },
};
const submissions = z.object({ sic: z.string() });
const filings = z.object({
  filings: z.object({
    recent: z.object({
      form: z.array(z.string()),
      accessionNumber: z.array(z.string()),
      primaryDocument: z.array(z.string()),
      filingDate: z.array(z.string()),
    }),
  }),
});
/** The newest annual report in a company's filing list. */
export function latestAnnual(body: string, cik: string): { url: string; filed: string } | null {
  const r = parseJson(body, filings).filings.recent,
    i = r.form.findIndex((f) => /^(10-K|20-F|40-F)$/.test(f)),
    file = r.primaryDocument[i],
    filed = r.filingDate[i];
  if (i < 0 || !file || !filed || !/^[\w-]+(\.[\w-]+)*\.html?$/i.test(file) || !/^\d{4}-\d{2}-\d{2}$/.test(filed)) return null;
  return { url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${r.accessionNumber[i]!.replace(/\D/g, "")}/${file}`, filed };
}
/** Companies whose reports are read, watched ones first, and how long before looking for a newer report. */
const REPORTS = 400,
  REREAD_DAYS = 90;
const secLinks: Adapter = {
  id: "sec_links",
  label: "SEC annual reports",
  everyS: 300,
  priority: 7,
  needs: ["SEC_USER_AGENT"],
  coverage: "Customers, suppliers and competitors named in annual reports. Watched companies first",
  terms: "Public filings, same limit of 2 requests a second",
  async run(c) {
    const day = etDate(c.now),
      old = addDays(day, -REREAD_DAYS),
      wanted = [...new Set((c.focus ?? []).flatMap((f) => f.cik ?? []))].slice(0, REPORTS),
      read = Object.fromEntries(Object.entries((c.cursor.read as Record<string, string>) ?? {}).filter(([k]) => wanted.includes(k))),
      todo = wanted.filter((k) => !read[k] || read[k] <= old).slice(0, c.busy ? 1 : 6),
      links: NonNullable<Batch["links"]> = [],
      notes: string[] = [];
    let bytes = 0;
    for (const cik of todo) {
      // A large report takes a while, so leave room for the rest of the pass.
      if (Date.now() > c.deadline - 20_000) break;
      try {
        const list = await sec(c, `https://data.sec.gov/submissions/CIK${cik}.json`, 10_000_000),
          annual = latestAnnual(list.body, cik);
        bytes += list.bytes;
        if (annual) {
          const r = await sec(c, annual.url, 25_000_000);
          bytes += r.bytes;
          for (const m of c.named?.(r.body) ?? []) links.push({ cik, ...m, ...annual });
        }
        read[cik] = day;
      } catch (e) {
        if (e instanceof ProviderError && ["rate_limited", "denied", "blocked"].includes(e.kind)) throw e;
        if (e instanceof ProviderError && (e.status === 404 || e.kind === "too_large" || e.kind === "malformed")) read[cik] = day;
        else notes.push(`${cik}: could not be read`);
      }
    }
    return {
      links,
      bytes,
      records: links.length,
      notes,
      cursor: { read },
      unchanged: !todo.length,
      ...(todo.length || !wanted.length ? {} : { againS: 21_600 }),
    };
  },
};
/** The company header of an EDGAR listing. It is a tenth the size of the full submissions file. */
export function parseSic(body: string): string {
  if (!/<company-info>/.test(body)) throw new ProviderError("malformed", "company header changed");
  return /<assigned-sic>(\d{3,4})<\/assigned-sic>/.exec(body)?.[1]?.padStart(4, "0") ?? "";
}
const secProfiles: Adapter = {
  id: "sec_profiles",
  label: "SEC company industries",
  everyS: 60,
  priority: 6,
  needs: ["SEC_USER_AGENT"],
  coverage: "Industry code for each filer. Watched and eligible companies first",
  terms: "Public data, same limit of 2 requests a second",
  async run(c) {
    const todo = (c.unprofiled ?? []).slice(0, c.busy ? 8 : 60),
      profiles: NonNullable<Batch["profiles"]> = [],
      notes: string[] = [];
    let bytes = 0;
    // Four at a time, because each answer takes about a second. The shared pace still allows only two requests a second.
    for (let i = 0; i < todo.length; i += 4) {
      // Leave room for the rest of the pass.
      if (Date.now() > c.deadline - 15_000) break;
      await Promise.all(
        todo.slice(i, i + 4).map(async (cik) => {
          try {
            // The small listing is slow for the largest filers, so those use the full file instead.
            const r = await sec(c, `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=S-8&count=10&output=atom`, undefined, 5_000)
              .then((x) => ({ bytes: x.bytes, sic: parseSic(x.body) }))
              .catch(async (e) => {
                if (!(e instanceof ProviderError) || !["timeout", "network", "http"].includes(e.kind) || e.status === 404) throw e;
                const x = await sec(c, `https://data.sec.gov/submissions/CIK${cik}.json`, 10_000_000);
                return { bytes: x.bytes, sic: parseJson(x.body, submissions).sic };
              });
            bytes += r.bytes;
            profiles.push({ cik, sic: r.sic });
          } catch (e) {
            if (e instanceof ProviderError && ["rate_limited", "denied", "blocked"].includes(e.kind)) throw e;
            // One unreadable company must not hold up the queue behind it.
            if (e instanceof ProviderError && (e.kind === "malformed" || e.status === 404)) profiles.push({ cik, sic: "" });
            else notes.push(`${cik}: could not be read`);
          }
        }),
      );
    }
    return { profiles, bytes, records: profiles.length, notes, unchanged: !todo.length, ...(todo.length ? {} : { againS: 300 }) };
  },
};
const secAdapter: Adapter = {
  id: "sec",
  label: "SEC EDGAR",
  everyS: 120,
  priority: 2,
  needs: ["SEC_USER_AGENT"],
  when: "weekday",
  coverage: "Latest filings, then the original document for eligible companies",
  terms: "Public filings. Identified client, at most 2 requests a second",
  async run(c) {
    let bytes = 0;
    const docs: DocumentInput[] = [],
      notes: string[] = [],
      wanted = new Set(c.ciks),
      seen = new Set((c.cursor.seen as string[]) ?? []),
      facts: FactRow[] = [];
    const feed = await sec(c, "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&owner=include&count=100&output=atom");
    bytes += feed.bytes;
    const fresh = parseCurrentFilings(feed.body).filter(
      (f) => FORMS.test(f.form) && ["Filer", "Subject", "Issuer"].includes(f.role) && wanted.has(f.cik) && !seen.has(f.accession),
    );
    const refiled = new Set<string>();
    for (const f of fresh.slice(0, 15)) {
      if (Date.now() > c.deadline) {
        notes.push("stopped at the time limit; remaining filings are picked up next run");
        break;
      }
      const base = `https://www.sec.gov/Archives/edgar/data/${Number(f.cik)}/${f.accession.replaceAll("-", "")}`;
      try {
        const idx = await sec(c, `${base}/index.json`),
          names = parseJson(idx.body, index).directory.item.map((i) => i.name);
        bytes += idx.bytes;
        const { name: main, ownership } = mainFile(f.form, names);
        if (!main || !/^[\w.-]+$/.test(main)) {
          seen.add(f.accession);
          continue;
        }
        const r = await sec(c, `${base}/${main}`, 4_000_000);
        bytes += r.bytes;
        const own = ownership ? parseOwnership(r.body) : null;
        docs.push({
          externalId: f.accession,
          accession: f.accession,
          formType: f.form.replace(/\/A$/, ""),
          url: `${base}/${main}`,
          issuerIds: [`cik:${own?.cik ?? f.cik}`],
          publishedAt: f.at,
          publishedDate: null,
          tz: "America/New_York",
          title: own ? `Form 4: ${own.owner} reports ${own.purchase ? "an open-market purchase" : "a transaction"}` : `${f.form} filed by ${f.company}`,
          excerpt: own
            ? [
                ...own.transactions.map((t) => `Code ${t.code}: ${t.shares} shares at ${t.price} on ${t.date}`),
                ...own.derivatives.map((t) => `Derivative, code ${t.code}: ${t.title} on ${t.date}`),
                ...own.footnotes.slice(0, 3).map((f) => `Footnote: ${f}`),
              ]
                .join(". ")
                .slice(0, 1200)
            : filingText(f.form, r.body),
          ...(own ? { hints: { insiderCode: own.purchase ? "P" : (own.transactions[0]?.code ?? "unknown") } } : {}),
        });
        seen.add(f.accession);
        if (/^10-[QK]/.test(f.form)) refiled.add(f.cik);
      } catch (e) {
        if (e instanceof ProviderError && ["rate_limited", "denied"].includes(e.kind)) throw e;
        notes.push(`${f.accession}: could not be read`);
      }
    }
    // Accounts are read once per company, and again after its next quarterly or annual report.
    const read = new Set(((c.cursor.facts as string[]) ?? []).filter((k) => !refiled.has(k)));
    for (const cik of (c.focus ?? [])
      .flatMap((f) => f.cik ?? [])
      .filter((k) => !read.has(k))
      .slice(0, c.busy ? 1 : 3)) {
      if (Date.now() > c.deadline - 10_000) break;
      try {
        const r = await sec(c, `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, 20_000_000);
        bytes += r.bytes;
        facts.push(...parseCompanyFacts(r.body));
        read.add(cik);
      } catch (e) {
        if (e instanceof ProviderError && ["rate_limited", "denied"].includes(e.kind)) throw e;
        // 404 means no structured accounts exist. Anything else is tried once more next pass.
        if (e instanceof ProviderError && (e.status === 404 || e.kind === "too_large" || e.kind === "malformed")) read.add(cik);
        else notes.push("company facts could not be read");
      }
    }
    return {
      documents: { sec: docs },
      facts,
      bytes,
      records: docs.length + facts.length,
      notes,
      cursor: { seen: [...seen].slice(-500), facts: [...read] },
    };
  },
};
// --- Alpaca market data, paper account, read-only ---
const alpacaPace = new Throttle(100, 60_000);
export const alpaca = async (c: Pick<Context, "fetch" | "env">, url: string) => {
  await alpacaPace.take();
  return c.fetch(url, {
    headers: { "APCA-API-KEY-ID": c.env.ALPACA_API_KEY_ID!, "APCA-API-SECRET-KEY": c.env.ALPACA_API_SECRET_KEY! },
    maxBytes: 12_000_000,
    gzip: true,
  });
};
const barsSchema = z.object({
  bars: z.record(z.string(), z.array(z.object({ t: z.string(), o: z.number(), h: z.number(), l: z.number(), c: z.number(), v: z.number() }))).nullable(),
  next_page_token: z.string().nullable().optional(),
});
export function parseBars(body: string, feed: string, timeframe: BarRow["timeframe"]): { rows: BarRow[]; next: string | null } {
  const d = parseJson(body, barsSchema);
  return {
    next: d.next_page_token ?? null,
    rows: Object.entries(d.bars ?? {}).flatMap(([symbol, bs]) =>
      bs.map((b) => ({
        symbol,
        start: new Date(b.t),
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
        volume: Math.round(b.v),
        feed,
        adjustment: "split",
        timeframe,
      })),
    ),
  };
}
const quotesSchema = z.object({ quotes: z.record(z.string(), z.object({ t: z.string(), bp: z.number(), ap: z.number() })) });
export const parseQuotes = (body: string): QuoteRow[] =>
  Object.entries(parseJson(body, quotesSchema).quotes).map(([symbol, q]) => ({
    symbol,
    feed: "iex",
    bid: q.bp || null,
    ask: q.ap || null,
    last: null,
    at: new Date(q.t),
  }));
const quotes: Adapter = {
  id: "alpaca_quotes",
  label: "Alpaca IEX quotes",
  everyS: 60,
  priority: 1,
  needs: ["ALPACA_API_KEY_ID", "ALPACA_API_SECRET_KEY"],
  when: "session",
  coverage: "Up to 30 symbols, IEX venue only",
  terms: "Paper account, data endpoints only",
  async run(c) {
    if (!c.symbols.length) return { bytes: 0, records: 0 };
    const r = await alpaca(
        c,
        `https://data.alpaca.markets/v2/stocks/quotes/latest?${new URLSearchParams({ symbols: c.symbols.slice(0, 30).join(","), feed: "iex" })}`,
      ),
      rows = parseQuotes(r.body);
    return { quotes: rows, bytes: r.bytes, records: rows.length };
  },
};
async function history(c: Context, timeframe: BarRow["timeframe"], days: number, size = 50): Promise<Batch> {
  const rows: BarRow[] = [],
    end = new Date(c.now.getTime() - 16 * 60_000),
    start = new Date(c.now.getTime() - days * 86_400_000);
  let bytes = 0;
  for (let i = 0; i < c.symbols.length; i += size) {
    let token: string | null = null;
    do {
      if (Date.now() > c.deadline) return { bars: rows, bytes, records: rows.length, notes: ["stopped at the time limit"] };
      const q = new URLSearchParams({
        symbols: c.symbols.slice(i, i + size).join(","),
        timeframe: timeframe === "day" ? "1Day" : "15Min",
        start: start.toISOString(),
        end: end.toISOString(),
        feed: "sip",
        adjustment: "split",
        limit: "10000",
        ...(token ? { page_token: token } : {}),
      });
      const r = await alpaca(c, `https://data.alpaca.markets/v2/stocks/bars?${q}`),
        p = parseBars(r.body, "sip", timeframe);
      rows.push(...p.rows);
      bytes += r.bytes;
      token = p.next;
    } while (token);
  }
  // A daily bar is still forming until its session has closed and settled.
  return { bars: timeframe === "day" ? rows.filter((b) => etDate(b.start) <= settledSession(c.now)) : rows, bytes, records: rows.length };
}
const split = z.object({ symbol: z.string(), ex_date: z.iso.date(), old_rate: z.number(), new_rate: z.number() });
const actionsSchema = z.object({
  corporate_actions: z.object({
    forward_splits: z.array(split).optional(),
    reverse_splits: z.array(split).optional(),
    cash_dividends: z.array(z.object({ symbol: z.string(), ex_date: z.iso.date(), rate: z.number() })).optional(),
  }),
  next_page_token: z.string().nullish(),
});
export function parseActions(body: string): { rows: ActionRow[]; next: string | null } {
  const d = parseJson(body, actionsSchema),
    a = d.corporate_actions;
  return {
    next: d.next_page_token ?? null,
    rows: [
      ...[...(a.forward_splits ?? []), ...(a.reverse_splits ?? [])].map((s) => ({
        symbol: s.symbol,
        kind: "split" as const,
        exDate: s.ex_date,
        ratio: s.old_rate > 0 && s.new_rate > 0 ? s.new_rate / s.old_rate : null,
        cash: null,
      })),
      ...(a.cash_dividends ?? []).map((s) => ({ symbol: s.symbol, kind: "dividend" as const, exDate: s.ex_date, ratio: null, cash: s.rate })),
    ],
  };
}
export const alpacaKeys: Adapter["needs"] = ["ALPACA_API_KEY_ID", "ALPACA_API_SECRET_KEY"];
const daily: Adapter = {
  id: "alpaca_daily",
  label: "Alpaca daily history",
  everyS: 21_600,
  priority: 3,
  needs: alpacaKeys,
  coverage: "All-exchange daily bars, split-adjusted",
  terms: quotes.terms,
  /** A name's long history is read once, 40 names at a time. Later passes read only the days since the last complete one, as a stored bar never changes. */
  async run(c) {
    const { had, through } = z.object({ had: z.array(z.string()).catch([]), through: z.iso.date().optional().catch(undefined) }).parse(c.cursor),
      settled = settledSession(c.now),
      gap = through ? Math.round((Date.parse(settled) - Date.parse(through)) / 86_400_000) : Infinity,
      // After a long pause everything is read again.
      filled = new Set(gap <= 60 ? had : []),
      waiting = c.symbols.filter((s) => !filled.has(s)),
      fresh = waiting.slice(0, 40),
      old = await history({ ...c, symbols: c.symbols.filter((s) => filled.has(s)) }, "day", Math.min(gap, 60) + 7),
      long = await history({ ...c, symbols: fresh }, "day", 150, 20).catch((e: unknown) => {
        // What the first part brought is kept.
        if (!old.records || !isSlow(e)) throw e;
        return { bars: [], bytes: 0, records: 0, notes: ["long history: request timed out"] } satisfies Batch;
      }),
      notes = [...(old.notes ?? []), ...(long.notes ?? [])];
    return {
      bars: [...old.bars!, ...long.bars!],
      bytes: old.bytes + long.bytes,
      records: old.records + long.records,
      ...(notes.length ? { notes } : {}),
      cursor: { had: c.symbols.filter((s) => filled.has(s) || (!long.notes && fresh.includes(s))), through: old.notes ? through : settled },
      ...(notes.length ? { againS: 60 } : waiting.length > fresh.length ? { againS: 5 } : {}),
    };
  },
};
/** Smaller companies are not in the liquid screen, but a story about one still needs a chart. Never makes a stock eligible by itself. */
const inNews: Adapter = {
  id: "alpaca_news",
  label: "Alpaca history for stocks in the news",
  everyS: 900,
  priority: 3,
  needs: alpacaKeys,
  coverage: "Daily bars for companies with a story in the last 10 days",
  terms: quotes.terms,
  run: async (c) => (c.symbols.length ? history(c, "day", 150) : { bytes: 0, records: 0, unchanged: true }),
};
const intraday: Adapter = {
  id: "alpaca_intraday",
  label: "Alpaca 15-minute history",
  everyS: 900,
  priority: 3,
  needs: alpacaKeys,
  when: "session",
  coverage: "All-exchange bars at least 16 minutes old",
  terms: quotes.terms,
  /** A newly watched name first gets the 20 sessions that relative volume needs. Later passes only top it up. */
  async run(c) {
    const filled = new Set(Array.isArray(c.cursor.filled) ? (c.cursor.filled as string[]) : []),
      waiting = c.symbols.filter((s) => !filled.has(s)),
      fresh = waiting.slice(0, 40),
      parts = await Promise.all([
        history({ ...c, symbols: c.symbols.filter((s) => filled.has(s)) }, "15min", 3),
        // Failing here leaves those names waiting, and keeps what came for the others.
        history({ ...c, symbols: fresh }, "15min", 32, 20).catch((e: unknown): Batch => {
          if (filled.size === 0 || !isSlow(e)) throw e;
          return { bars: [], bytes: 0, records: 0, notes: ["long history: request timed out"] };
        }),
      ]);
    const notes = parts.flatMap((p) => p.notes ?? []);
    return {
      bars: parts.flatMap((p) => p.bars ?? []),
      bytes: parts[0].bytes + parts[1].bytes,
      records: parts[0].records + parts[1].records,
      notes,
      // Names no longer watched drop out, so they are refilled if they return.
      cursor: { filled: c.symbols.filter((s) => filled.has(s) || (!parts[1].notes && fresh.includes(s))) },
      ...(parts[1].notes ? { againS: 60 } : waiting.length > fresh.length ? { againS: 5 } : {}),
    };
  },
};
/** The connection was too slow or dropped, so a smaller request may still succeed. */
const isSlow = (e: unknown) => e instanceof ProviderError && (e.kind === "timeout" || e.kind === "network");
const BATCH = 200,
  SMALLEST = 25;
/** Once per completed session, screens every listed common stock on price and typical dollar volume, and keeps history only for those near the limits. */
const universe: Adapter = {
  id: "alpaca_universe",
  label: "Alpaca market screen",
  everyS: 1_800,
  priority: 3,
  needs: alpacaKeys,
  coverage: "All listed common stocks once a day, history kept for liquid ones",
  terms: quotes.terms,
  async run(c) {
    const session = settledSession(c.now),
      // Many names joining at once, as when their share type is settled, are screened now instead of after the next session.
      joined = c.symbols.length - Number(c.cursor.of ?? c.cursor.next ?? 0) > 20,
      same = c.cursor.day === session && !joined,
      kept = new Set((c.cursor.kept as string[] | undefined) ?? []),
      bars: BarRow[] = [];
    // Requests shrink when the connection cannot carry them in time, and grow again when it can.
    let size = Math.min(BATCH, Math.max(SMALLEST, Number(c.cursor.size) || BATCH)),
      failure: unknown = null,
      next = same ? Number(c.cursor.next ?? 0) : 0,
      bytes = 0,
      records = 0;
    if (same && next >= c.symbols.length) return { bytes: 0, records: 0, unchanged: true };
    const started = Date.now();
    while (next < c.symbols.length && Date.now() < c.deadline - 15_000 && Date.now() - started < 20_000) {
      const begun = Date.now(),
        groups = [0, 1, 2].map((k) => c.symbols.slice(next + k * size, next + (k + 1) * size)).filter((g) => g.length);
      const done = await Promise.allSettled(
        groups.map(async (symbols) => {
          const recent = await history({ ...c, symbols }, "day", 35, BATCH),
            by = Map.groupBy(recent.bars ?? [], (b) => b.symbol);
          const liquid = symbols.filter((s) => {
            const xs = (by.get(s) ?? []).slice(-20),
              flow = xs.map((b) => b.close * b.volume).sort((a, b) => a - b);
            return xs.length === 20 && xs.at(-1)!.close >= c.screen!.price * 0.8 && flow[10]! >= c.screen!.dollarVolume * 0.8;
          });
          const add = liquid.filter((s) => !kept.has(s)),
            full = add.length ? await history({ ...c, symbols: add }, "day", 150, BATCH) : null;
          return {
            n: symbols.length,
            cut: !!(recent.notes || full?.notes),
            add,
            bytes: recent.bytes + (full?.bytes ?? 0),
            bars: [...(full?.bars ?? []), ...liquid.filter((s) => kept.has(s)).flatMap((s) => by.get(s)!)],
          };
        }),
      );
      // Whatever arrived ahead of the first gap is kept.
      let whole = true;
      for (const r of done) {
        if (r.status === "rejected") {
          if (!isSlow(r.reason)) throw r.reason;
          failure = r.reason;
        }
        if (r.status === "rejected" || r.value.cut) {
          whole = false;
          break;
        }
        for (const s of r.value.add) kept.add(s);
        for (const b of r.value.bars) bars.push(b);
        bytes += r.value.bytes;
        next += r.value.n;
      }
      records = bars.length;
      if (!whole) break;
      if (Date.now() - begun < 6_000) size = Math.min(BATCH, size * 2);
    }
    if (failure) {
      // Nothing smaller is left to try, so this counts as a failure and waits longer each time.
      if (size === SMALLEST && next === (same ? Number(c.cursor.next ?? 0) : 0)) throw failure;
      size = Math.max(SMALLEST, Math.floor(size / 2));
    }
    return {
      bars,
      bytes,
      records,
      cursor: { day: session, next, of: c.symbols.length, size, kept: [...kept] },
      ...(next < c.symbols.length ? { againS: 5 } : {}),
    };
  },
};
const calendar: Adapter = {
  id: "alpaca_calendar",
  label: "Alpaca exchange calendar",
  everyS: 86_400,
  priority: 1,
  needs: alpacaKeys,
  coverage: "Session open and close times",
  terms: quotes.terms,
  async run(c) {
    const day = (n: number) => etDate(new Date(c.now.getTime() + n * 86_400_000)),
      r = await alpaca(c, `https://paper-api.alpaca.markets/v2/calendar?start=${day(-200)}&end=${day(60)}`);
    const rows = parseJson(
      r.body,
      z.array(z.object({ date: z.iso.date(), open: z.string().regex(/^\d{2}:\d{2}$/), close: z.string().regex(/^\d{2}:\d{2}$/) })),
    );
    const at = (d: string, t: string) => etInstant(d, +t.slice(0, 2), +t.slice(3));
    return { sessions: rows.map((x) => ({ date: x.date, openAt: at(x.date, x.open), closeAt: at(x.date, x.close) })), bytes: r.bytes, records: rows.length };
  },
};
const corporate: Adapter = {
  id: "alpaca_actions",
  label: "Alpaca splits and dividends",
  everyS: 21_600,
  priority: 2,
  needs: alpacaKeys,
  coverage: "Watched names, 40 days back and 30 ahead",
  terms: quotes.terms,
  async run(c) {
    const rows: ActionRow[] = [],
      day = (n: number) => etDate(new Date(c.now.getTime() + n * 86_400_000));
    let bytes = 0;
    for (let i = 0; i < c.symbols.length; i += 50) {
      let token: string | null = null;
      do {
        if (Date.now() > c.deadline) return { actions: rows, bytes, records: rows.length, notes: ["stopped at the time limit"] };
        const q = new URLSearchParams({
          symbols: c.symbols.slice(i, i + 50).join(","),
          types: "forward_split,reverse_split,cash_dividend",
          start: day(-40),
          end: day(30),
          limit: "1000",
          ...(token ? { page_token: token } : {}),
        });
        const r = await alpaca(c, `https://data.alpaca.markets/v1/corporate-actions?${q}`),
          p = parseActions(r.body);
        rows.push(...p.rows);
        bytes += r.bytes;
        token = p.next;
      } while (token);
    }
    return { actions: rows, bytes, records: rows.length };
  },
};
// --- Finnhub ---
const finnhubPace = new Throttle(30, 60_000);
export function parseFinnhub(body: string): DocumentInput[] {
  const rows = parseJson(
    body,
    z.array(
      z.object({
        id: z.number(),
        datetime: z.number(),
        headline: z.string(),
        summary: z.string().optional(),
        source: z.string().optional(),
        url: z.string().optional(),
        related: z.string().optional(),
      }),
    ),
  );
  return rows
    .filter((n) => n.headline)
    .map((n) => ({
      externalId: String(n.id),
      title: plain(n.headline, 400),
      excerpt: plain(n.summary, 600),
      url: safeLink(n.url),
      author: n.source ?? null,
      publishedAt: n.datetime > 0 ? new Date(n.datetime * 1000) : null,
      publishedDate: null,
      tz: n.datetime > 0 ? "UTC" : null,
      about: n.related?.split(",").filter((x) => /^[A-Z.]{1,6}$/.test(x)) ?? [],
    }));
}
const finnhub: Adapter = {
  id: "finnhub",
  label: "Finnhub news",
  everyS: 300,
  priority: 3,
  needs: ["FINNHUB_API_KEY"],
  coverage: "Market news plus a rotating set of active names",
  terms: "Personal use only, free plan",
  async run(c) {
    const get = async (path: string) => {
      await finnhubPace.take();
      return c.fetch(`https://finnhub.io/api/v1/${path}`, { headers: { "X-Finnhub-Token": c.env.FINNHUB_API_KEY! } });
    };
    const g = await get("news?category=general"),
      docs = parseFinnhub(g.body);
    let bytes = g.bytes;
    const at = Number(c.cursor.at ?? 0),
      n = Math.min(8, c.symbols.length),
      to = etDate(c.now),
      from = etDate(new Date(c.now.getTime() - 2 * 86_400_000));
    for (let i = 0; i < n && Date.now() < c.deadline; i++) {
      const s = c.symbols[(at + i) % c.symbols.length]!,
        r = await get(`company-news?symbol=${encodeURIComponent(s)}&from=${from}&to=${to}`);
      bytes += r.bytes;
      docs.push(...parseFinnhub(r.body).slice(0, 25));
    }
    return { documents: { finnhub: docs }, bytes, records: docs.length, cursor: { at: at + n } };
  },
};
const earningsSchema = z.object({
  earningsCalendar: z.array(
    z.object({
      symbol: z.string(),
      date: z.iso.date(),
      hour: z.string().nullish(),
      quarter: z.number().nullish(),
      year: z.number().nullish(),
      epsEstimate: z.number().nullish(),
      epsActual: z.number().nullish(),
    }),
  ),
});
/** An answer never holds more than this many rows, and nothing says when some were left out. */
const EARNINGS_MAX = 1500;
export const parseEarnings = (body: string): EarningsRow[] =>
  parseJson(body, earningsSchema).earningsCalendar.map((e) => ({
    symbol: e.symbol,
    date: e.date,
    when: e.hour === "bmo" ? "before" : e.hour === "amc" ? "after" : null,
  }));
/** Reports already out, with both the expected and the real figure. */
export const parseResults = (body: string): Result[] =>
  parseJson(body, earningsSchema).earningsCalendar.flatMap((e) =>
    e.epsActual == null || e.epsEstimate == null
      ? []
      : [
          {
            symbol: e.symbol,
            name: "",
            date: e.date,
            when: e.hour === "bmo" ? ("before" as const) : e.hour === "amc" ? ("after" as const) : null,
            quarter: e.quarter && e.year ? `Q${e.quarter} ${e.year}` : null,
            expected: e.epsEstimate,
            actual: e.epsActual,
          },
        ],
  );
const earnings: Adapter = {
  id: "finnhub_earnings",
  label: "Finnhub earnings dates",
  everyS: 43_200,
  priority: 2,
  needs: ["FINNHUB_API_KEY"],
  coverage: "Expected earnings dates for the next 14 weeks, and the results of the last two. Some dates move before the company confirms them",
  terms: "Personal use only. The free plan lists coming dates and one past month",
  async run(c) {
    const rows: EarningsRow[] = [],
      results: Result[] = [],
      today = etDate(c.now);
    let bytes = 0;
    const read = async (from: string, days: number): Promise<void> => {
      await finnhubPace.take();
      const r = await c.fetch(`https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${addDays(from, days - 1)}`, {
          headers: { "X-Finnhub-Token": c.env.FINNHUB_API_KEY! },
        }),
        got = parseEarnings(r.body);
      bytes += r.bytes;
      if (got.length < EARNINGS_MAX) return void (rows.push(...got), results.push(...parseResults(r.body)));
      // Part of the list was cut off, so ask for shorter periods.
      if (days === 1) throw new ProviderError("malformed", "more earnings dates in one day than an answer can hold");
      const half = Math.ceil(days / 2);
      await read(from, half);
      await read(addDays(from, half), days - half);
    };
    for (let d = 0; d < 98; d += 14) await read(addDays(today, d), 14);
    // Fourteen weeks without a single date is a fault, not news. Nothing is withdrawn because of it.
    if (!rows.length) throw new ProviderError("malformed", "the earnings calendar came back empty");
    for (const d of [14, 7]) await read(addDays(today, -d), 7);
    return { earnings: rows, lists: results.length ? { "results:finnhub": gatherResults([], results, today) } : {}, bytes, records: rows.length };
  },
};
const profile2 = z.object({ currency: z.string().nullish(), marketCapitalization: z.number().nullish() });
/** Reported in millions of the listed currency. Anything but dollars is left unavailable. */
export function parseMarketCap(body: string): number | null {
  const p = parseJson(body, profile2);
  return p.currency === "USD" && p.marketCapitalization && p.marketCapitalization > 0 ? Math.round(p.marketCapitalization * 1e6) : null;
}
export const CAP_MAX_AGE_DAYS = 7;
const marketCaps: Adapter = {
  id: "finnhub_profile",
  label: "Finnhub market values",
  everyS: 120,
  priority: 6,
  needs: ["FINNHUB_API_KEY"],
  coverage: "Market value of watched and eligible companies, renewed weekly",
  terms: "Personal use only, free plan",
  async run(c) {
    const day = etDate(c.now),
      old = etDate(new Date(+c.now - CAP_MAX_AGE_DAYS * 86_400_000)),
      todo = (c.sized ?? c.focus ?? []).filter((f) => !f.capAsOf || f.capAsOf <= old).slice(0, 12),
      caps: NonNullable<Batch["caps"]> = [];
    let bytes = 0;
    for (const f of todo) {
      if (Date.now() > c.deadline - 10_000) break;
      await finnhubPace.take();
      const r = await c.fetch(`https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(f.symbol)}`, {
        headers: { "X-Finnhub-Token": c.env.FINNHUB_API_KEY! },
      });
      bytes += r.bytes;
      caps.push({ symbol: f.symbol, value: parseMarketCap(r.body), asOf: day });
    }
    return { caps, bytes, records: caps.length, unchanged: !todo.length };
  },
};
const listing = z.array(z.object({ symbol: z.string(), type: z.string() }));
/** Finnhub's words for a listing, in ours. "PUBLIC", an empty answer and anything new say nothing, so they stay unresolved. */
const STATED: Record<string, string> = {
  "Common Stock": "common",
  REIT: "common",
  ADR: "adr",
  "NY Reg Shrs": "adr",
  "Closed-End Fund": "fund",
  "Open-End Fund": "fund",
  ETP: "fund",
  "Royalty Trst": "fund",
  MLP: "unit",
  "Ltd Part": "unit",
  Unit: "unit",
  "Equity WRT": "warrant",
  Right: "right",
};
export const parseTypes = (body: string): Map<string, string | null> => new Map(parseJson(body, listing).map((x) => [x.symbol, STATED[x.type] ?? null]));
const shareTypes: Adapter = {
  id: "finnhub_types",
  label: "Finnhub share types",
  everyS: 86_400,
  priority: 4,
  needs: ["FINNHUB_API_KEY"],
  coverage: "Kind of share, only for listings whose exchange name does not say",
  terms: "Personal use only, free plan",
  async run(c) {
    if (!c.untyped?.length) return { bytes: 0, records: 0, unchanged: true };
    const stated = new Map<string, string | null>();
    let bytes = 0;
    for (const mic of ["XNYS", "XNAS", "XASE"]) {
      await finnhubPace.take();
      const r = await c.fetch(`https://finnhub.io/api/v1/stock/symbol?exchange=US&mic=${mic}`, { headers: { "X-Finnhub-Token": c.env.FINNHUB_API_KEY! } }),
        got = parseTypes(r.body);
      // An empty exchange is a fault. Nothing already settled is undone because of it.
      if (!got.size) throw new ProviderError("malformed", "the list of listings came back empty");
      bytes += r.bytes;
      for (const [symbol, type] of got) stated.set(symbol, type);
    }
    const types = c.untyped.map((symbol) => ({ symbol, type: stated.get(symbol) ?? null }));
    return { types, bytes, records: types.filter((t) => t.type).length };
  },
};
// --- SAM.gov ---
const samSchema = z.object({
  totalRecords: z.number(),
  opportunitiesData: z.array(
    z.object({
      noticeId: z.string(),
      title: z.string(),
      type: z.string(),
      postedDate: z.string(),
      solicitationNumber: z.string().nullish(),
      uiLink: z.string().nullish(),
      fullParentPathName: z.string().nullish(),
      award: z.object({ amount: z.union([z.string(), z.number()]).nullish(), awardee: z.object({ name: z.string().nullish() }).nullish() }).nullish(),
    }),
  ),
});
export function parseSam(body: string): DocumentInput[] {
  return parseJson(body, samSchema).opportunitiesData.map((o) => {
    const award = /award/i.test(o.type),
      who = plain(o.award?.awardee?.name, 200),
      amount = Number(o.award?.amount ?? NaN);
    return {
      externalId: o.noticeId,
      title: `${award ? "Contract award notice" : /sources sought|presolicitation|intent/i.test(o.type) ? "Procurement signal" : "Solicitation"}: ${plain(o.title, 300)}`,
      url: safeLink(o.uiLink),
      subject: o.solicitationNumber || o.noticeId,
      counterparty: o.fullParentPathName?.split(".")[0] ?? null,
      publishedAt: null,
      publishedDate: /^\d{4}-\d{2}-\d{2}/.exec(o.postedDate)?.[0] ?? null,
      tz: null,
      excerpt: award
        ? `Awardee: ${who || "not stated"}. ${Number.isFinite(amount) ? `Stated award value $${amount}, potential value including any option years; amount obligated not stated.` : "Value not stated."}`
        : `Notice type: ${o.type}. No award has been made.`,
    };
  });
}
const sam: Adapter = {
  id: "sam",
  label: "SAM.gov opportunities",
  everyS: 86_400,
  priority: 7,
  needs: ["SAM_GOV_API_KEY"],
  coverage: "Award notices and presolicitations since yesterday, up to 3 pages",
  terms: "Public data, daily allowance depends on account role",
  async run(c) {
    const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}`,
      docs: DocumentInput[] = [];
    let bytes = 0;
    for (let page = 0; page < 3; page++) {
      const q = new URLSearchParams({
        api_key: c.env.SAM_GOV_API_KEY!,
        postedFrom: us(etDate(new Date(c.now.getTime() - 86_400_000))),
        postedTo: us(etDate(c.now)),
        ptype: "a,p",
        limit: "1000",
        offset: String(page),
      });
      const r = await c.fetch(`https://api.sam.gov/opportunities/v2/search?${q}`, { maxBytes: 15_000_000, timeoutMs: 45_000 }),
        rows = parseSam(r.body);
      bytes += r.bytes;
      docs.push(...rows);
      if (rows.length < 1000) break;
    }
    return { documents: { sam: docs }, bytes, records: docs.length };
  },
};
// --- Adanos: one request each. The caller must hold a quota reservation. ---
const trend = z.array(
  z.object({
    ticker: z.string(),
    mentions: z.number().nullish(),
    total_upvotes: z.number().nullish(),
    sentiment_score: z.number().nullish(),
    buzz_score: z.number().nullish(),
    bullish_pct: z.number().nullish(),
    bearish_pct: z.number().nullish(),
  }),
);
const detail = trend.element.extend({
  found: z.boolean().nullish(),
  top_mentions: z
    .array(z.object({ text_snippet: z.string(), subreddit: z.string().nullish(), upvotes: z.number().nullish(), created_utc: z.string().nullish() }))
    .nullish(),
  top_tweets: z.array(z.object({ text_snippet: z.string(), likes: z.number().nullish(), created_at: z.string().nullish() })).nullish(),
  daily_trend: z.array(z.object({ date: z.string(), mentions: z.number() })).nullish(),
  unique_authors: z.number().nullish(),
});
/** Three short extracts for private reading. The free plan allows internal use; user names are personal data and are dropped. */
export function extracts(d: z.infer<typeof detail>) {
  return [
    ...(d.top_mentions ?? []).map((m) => ({
      text: m.text_snippet,
      where: m.subreddit ? `r/${m.subreddit}` : "Reddit",
      votes: m.upvotes ?? null,
      at: m.created_utc ?? null,
    })),
    ...(d.top_tweets ?? []).map((m) => ({ text: m.text_snippet, where: "X", votes: m.likes ?? null, at: m.created_at ?? null })),
  ]
    .map((m) => ({ ...m, text: plain(m.text, 280).replace(/@\w+/g, "@…"), at: m.at && !Number.isNaN(Date.parse(m.at)) ? new Date(m.at).toISOString() : null }))
    .filter((m) => m.text)
    .slice(0, 3);
}
export async function adanos(
  c: Pick<Context, "fetch" | "env">,
  platform: "reddit" | "x",
  symbol?: string,
): Promise<{ rows: NonNullable<Batch["attention"]>; headers: Record<string, string>; bytes: number }> {
  const r = await c.fetch(`https://api.adanos.com/${platform}/stocks/v1/${symbol ? `stock/${encodeURIComponent(symbol)}` : "trending?limit=100&type=stock"}`, {
    headers: { "X-API-Key": c.env.ADANOS_API_KEY! },
  });
  const row = (t: z.infer<typeof trend>[number], i: number | null, extra = {}) => ({
    source: `adanos:${platform}`,
    symbol: t.ticker,
    mentions: t.mentions ?? null,
    rank: i === null ? null : i + 1,
    upvotes: t.total_upvotes ?? null,
    priorMentions: null,
    priorRank: null,
    detail: { sentiment: t.sentiment_score, buzz: t.buzz_score, bullish: t.bullish_pct, bearish: t.bearish_pct, ...extra },
  });
  if (!symbol) return { rows: parseJson(r.body, trend).map((t, i) => row(t, i)), headers: r.headers, bytes: r.bytes };
  const d = parseJson(r.body, detail);
  return {
    rows: d.found === false || d.mentions == null ? [] : [row(d, null, { daily: d.daily_trend, authors: d.unique_authors, extracts: extracts(d) })],
    headers: r.headers,
    bytes: r.bytes,
  };
}
export const KEYED_ADAPTERS = [
  calendar,
  quotes,
  corporate,
  secMap,
  secAdapter,
  secProfiles,
  secLinks,
  universe,
  daily,
  inNews,
  intraday,
  finnhub,
  earnings,
  marketCaps,
  shareTypes,
  sam,
];
