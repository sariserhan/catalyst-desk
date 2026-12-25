import { z } from "zod";
import { companyKey, norm } from "@/domain/identity";
import { etDate, etInstant } from "@/domain/time";
import type { DocumentInput } from "@/engine/ingest";
import { ProviderError } from "./http";
import { parseFeed, parseJson, parseXml, plain } from "./parse";
import type { Adapter, Batch, DirectoryRow, HaltRow } from "./types";

export function securityType(name: string, etf: boolean): string {
  if (etf) return "fund";
  const n = name.toLowerCase();
  // A warrant on foreign shares names those shares too.
  if (/\b(warrants?|adw)\b/.test(n)) return "warrant";
  if (/\b(american depositary|new york registry|adrs?|ads)\b/.test(n)) return "adr";
  if (/\brights?\b/.test(n)) return "right";
  if (/\bunits?\b/.test(n)) return "unit";
  if (/\b(preferred|preference|depositary shares?)\b/.test(n)) return "preferred";
  if (/\b(notes?|debentures?|bonds?)\b/.test(n)) return "note";
  if (/\b(fund|trust|etn)\b/.test(n) && !/common stock/.test(n)) return "fund";
  if (/\b(acquisition corp|blank check)\b/.test(n)) return "unknown";
  return /\b(common stock|common shares?|ordinary shares?)\b/.test(n) ? "common" : "unknown";
}
export function parseDirectory(body: string, file: "nasdaq" | "other"): DirectoryRow[] {
  const lines = body.split(/\r?\n/).filter(Boolean),
    head = lines[0]?.split("|") ?? [];
  if (!head.includes("Security Name") || !head.includes("Test Issue") || !head.includes("ETF"))
    throw new ProviderError("malformed", "directory columns changed");
  const col = (n: string) => head.indexOf(n),
    exchanges: Record<string, string> = { N: "NYSE", A: "NYSE American", P: "NYSE Arca", Z: "Cboe", V: "IEX" };
  return lines
    .slice(1)
    .filter((l) => !l.startsWith("File Creation"))
    .flatMap((l) => {
      const c = l.split("|"),
        symbol = c[0]!.trim();
      if (c[col("Test Issue")] === "Y" || !/^[A-Z][A-Z.]{0,6}$/.test(symbol)) return [];
      const status = file === "nasdaq" ? (c[col("Financial Status")] ?? "") : "",
        name = c[col("Security Name")]!.trim();
      return [
        {
          symbol,
          name,
          exchange: file === "nasdaq" ? "Nasdaq" : (exchanges[c[col("Exchange")]!] ?? "other"),
          securityType: securityType(name, c[col("ETF")] === "Y"),
          bankrupt: /[QGJK]/.test(status),
        },
      ];
    });
}
const directory: Adapter = {
  id: "directory",
  label: "Exchange symbol directory",
  everyS: 86_400,
  priority: 4,
  needs: [],
  coverage: "Nasdaq- and NYSE-listed symbols, refreshed daily",
  terms: "Nasdaq Trader public files",
  async run({ fetch }) {
    const a = await fetch("https://www.nasdaqtrader.com/dynamic/symdir/nasdaqlisted.txt"),
      b = await fetch("https://www.nasdaqtrader.com/dynamic/symdir/otherlisted.txt");
    const rows = [...parseDirectory(a.body, "nasdaq"), ...parseDirectory(b.body, "other")];
    return { directory: rows, records: rows.length, bytes: a.bytes + b.bytes };
  },
};
export function parseHalts(body: string): HaltRow[] {
  const doc = parseXml(body) as { rss?: { channel?: { item?: unknown } } };
  if (!doc.rss?.channel) throw new ProviderError("malformed", "halt feed changed");
  const at = (date: string, time: string) => {
    const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date),
      t = /^(\d{2}):(\d{2}):(\d{2})/.exec(time);
    return d && t ? etInstant(`${d[3]}-${d[1]}-${d[2]}`, +t[1]!, +t[2]!, +t[3]!) : null;
  };
  const items = doc.rss.channel.item === undefined ? [] : ([doc.rss.channel.item].flat() as Record<string, unknown>[]);
  return items.map((i) => {
    const f = (k: string) => plain(i[`ndaq:${k}`], 40),
      haltedAt = at(f("HaltDate"), f("HaltTime")),
      symbol = f("IssueSymbol");
    if (!symbol || !haltedAt) throw new ProviderError("malformed", "halt entry changed");
    return { symbol, code: f("ReasonCode"), haltedAt, resumeAt: at(f("ResumptionDate"), f("ResumptionTradeTime")) };
  });
}
const halts: Adapter = {
  id: "halts",
  label: "Nasdaq Trader halts",
  everyS: 60,
  priority: 1,
  needs: [],
  when: "session",
  coverage: "US-listed trading halts and resumptions",
  terms: "Public RSS, at most once a minute",
  async run({ fetch }) {
    const r = await fetch("https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts");
    const rows = parseHalts(r.body);
    return { halts: rows, records: rows.length, bytes: r.bytes };
  },
};
export const FEEDS = [
  { id: "feed:fed", name: "Federal Reserve", industry: "Institutions", url: "https://www.federalreserve.gov/feeds/press_all.xml" },
  {
    id: "feed:fda",
    name: "FDA press releases",
    industry: "Healthcare",
    url: "https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/press-releases/rss.xml",
  },
  { id: "feed:nvidia", name: "NVIDIA newsroom", industry: "Semiconductors", url: "https://nvidianews.nvidia.com/releases.xml" },
  {
    id: "feed:war",
    name: "Department of War contracts",
    industry: "Defense",
    url: "https://www.war.gov/DesktopModules/ArticleCS/RSS.ashx?ContentType=400&Site=945&max=10",
  },
  { id: "feed:nasa", name: "NASA news releases", industry: "Space", url: "https://www.nasa.gov/news-release/feed/" },
  { id: "feed:lockheed", name: "Lockheed Martin", industry: "Defense", url: "https://news.lockheedmartin.com/news-releases?pagetemplate=rss" },
  { id: "feed:apple", name: "Apple Newsroom", industry: "Technology", url: "https://www.apple.com/newsroom/rss-feed.rss" },
  { id: "feed:microsoft", name: "Microsoft blog", industry: "Technology", url: "https://blogs.microsoft.com/feed/" },
  { id: "feed:cisa", name: "CISA advisories", industry: "Cybersecurity", url: "https://www.cisa.gov/cybersecurity-advisories/all.xml" },
  { id: "feed:doj", name: "Justice Department", industry: "Institutions", url: "https://www.justice.gov/news/rss?type=press_release" },
];
const announcements: Adapter = {
  id: "announcements",
  label: "Company and official feeds",
  everyS: 600,
  priority: 3,
  needs: [],
  coverage: `${FEEDS.length} curated feeds plus any you add, partial coverage`,
  terms: "Publisher RSS. Headline, short excerpt and link kept",
  async run({ fetch, cursor, feeds }) {
    const list = feeds ?? FEEDS.map((f) => ({ ...f, issuerId: null }));
    const documents: Record<string, DocumentInput[]> = {},
      next = { ...cursor },
      notes: string[] = [];
    let bytes = 0,
      records = 0;
    const results = await Promise.allSettled(
      list.map(async (f) => {
        const seen = (cursor[f.id] ?? {}) as { etag?: string; modified?: string };
        const r = await fetch(f.url, {
          approved: [f.url],
          headers: { ...(seen.etag ? { "if-none-match": seen.etag } : {}), ...(seen.modified ? { "if-modified-since": seen.modified } : {}) },
        });
        return { f, r, items: r.notModified ? [] : parseFeed(r.body) };
      }),
    );
    results.forEach((x, i) => {
      if (x.status === "rejected") {
        notes.push(`${list[i]!.name}: ${x.reason instanceof ProviderError ? x.reason.kind : "failed"}`);
        return;
      }
      const { f, r, items } = x.value;
      bytes += r.bytes;
      records += items.length;
      if (!r.notModified) next[f.id] = { etag: r.headers.etag, modified: r.headers["last-modified"] };
      documents[f.id] = items.map((d) => ({
        externalId: d.id,
        title: d.title,
        excerpt: d.excerpt,
        url: d.url,
        publishedAt: d.publishedAt,
        publishedDate: d.publishedDate,
        tz: d.tz,
        ...(f.issuerId ? { issuerIds: [f.issuerId] } : {}),
      }));
    });
    if (list.length && notes.length === list.length) throw new ProviderError("network", "every feed failed");
    return { documents, cursor: next, bytes, records, notes };
  },
};
const story = z
  .object({
    id: z.number(),
    type: z.string(),
    title: z.string().optional(),
    url: z.string().optional(),
    text: z.string().optional(),
    kids: z.array(z.number()).optional(),
    by: z.string().optional(),
    time: z.number(),
    dead: z.boolean().optional(),
    deleted: z.boolean().optional(),
  })
  .nullable();
interface Thread {
  id: number;
  title: string;
  root: string;
  at: number;
  read: number[];
}
const PER_THREAD = 10,
  PER_CHECK = 20;
const hackernews: Adapter = {
  id: "hackernews",
  label: "Hacker News",
  everyS: 300,
  priority: 5,
  needs: [],
  coverage: "Up to 40 new stories per check, and up to 10 replies on stories that name a listed company",
  terms: "Public API. Relevant stories only",
  async run({ fetch, cursor, mentions, now }) {
    const r = await fetch("https://hacker-news.firebaseio.com/v0/newstories.json"),
      last = Number(cursor.last ?? 0);
    const all = parseJson(r.body, z.array(z.number())),
      ids = all.filter((i) => i > last).slice(0, 40);
    let bytes = r.bytes;
    const docs: DocumentInput[] = [],
      item = (id: number) => fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`),
      threads = ((cursor.threads as Thread[]) ?? []).filter((t) => +now - t.at < 86_400_000);
    for (let i = 0; i < ids.length; i += 8)
      for (const x of await Promise.all(ids.slice(i, i + 8).map(item))) {
        const s = parseJson(x.body, story);
        bytes += x.bytes;
        if (s?.title && !s.dead && !s.deleted) {
          if (mentions?.(s.title))
            threads.push({ id: s.id, title: plain(s.title, 300), root: s.url ?? `https://news.ycombinator.com/item?id=${s.id}`, at: +now, read: [] });
          docs.push({
            externalId: String(s.id),
            title: plain(s.title, 400),
            excerpt: "",
            url: `https://news.ycombinator.com/item?id=${s.id}`,
            rootUrl: s.url ?? null,
            author: s.by ?? null,
            publishedAt: new Date(s.time * 1000),
            publishedDate: null,
            tz: "UTC",
          });
        }
      }
    const open = threads.slice(-10);
    let left = PER_CHECK;
    for (const t of open) {
      if (left <= 0) break;
      const s = await item(t.id);
      bytes += s.bytes;
      const next = (parseJson(s.body, story)?.kids ?? []).filter((k) => !t.read.includes(k)).slice(0, Math.min(left, PER_THREAD - t.read.length));
      left -= next.length;
      for (const x of await Promise.all(next.map(item))) {
        const c = parseJson(x.body, story),
          text = plain(c?.text, 400);
        bytes += x.bytes;
        if (c && text && !c.dead && !c.deleted)
          docs.push({
            externalId: String(c.id),
            title: `Comment on: ${t.title}`,
            excerpt: text,
            url: `https://news.ycombinator.com/item?id=${c.id}`,
            rootUrl: t.root,
            author: null,
            publishedAt: new Date(c.time * 1000),
            publishedDate: null,
            tz: "UTC",
            discussion: true,
          });
      }
      t.read.push(...next);
    }
    return { documents: { hackernews: docs }, cursor: { last: Math.max(last, ...all), threads: open }, bytes, records: docs.length, unchanged: !docs.length };
  },
};
const count = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v)));
const ape = z.object({
  pages: z.number(),
  results: z.array(z.object({ rank: count, ticker: z.string(), mentions: count, upvotes: count, rank_24h_ago: count, mentions_24h_ago: count })),
});
const apewisdom: Adapter = {
  id: "apewisdom",
  label: "ApeWisdom Reddit attention",
  everyS: 1_800,
  priority: 6,
  needs: [],
  coverage: "Rolling 24-hour Reddit counts. A change in attention, not new posts",
  terms: "Public API, at most twice an hour",
  async run({ fetch }) {
    const attention: NonNullable<Batch["attention"]> = [];
    let bytes = 0;
    for (const f of ["all-stocks", "wallstreetbets"]) {
      const r = await fetch(`https://apewisdom.io/api/v1.0/filter/${f}/page/1`),
        d = parseJson(r.body, ape);
      bytes += r.bytes;
      for (const x of d.results)
        attention.push({
          source: `ape:${f}`,
          symbol: x.ticker,
          mentions: x.mentions,
          rank: x.rank,
          upvotes: x.upvotes,
          priorMentions: x.mentions_24h_ago,
          priorRank: x.rank_24h_ago,
          detail: { window: "rolling 24h" },
        });
    }
    return { attention, bytes, records: attention.length };
  },
};
const dateStruct = z.object({ date: z.string(), type: z.string().optional() }).optional();
const trials = z.object({
  studies: z.array(
    z.object({
      hasResults: z.boolean().optional(),
      protocolSection: z.object({
        identificationModule: z.object({ nctId: z.string(), briefTitle: z.string() }),
        statusModule: z.object({ overallStatus: z.string(), primaryCompletionDateStruct: dateStruct, lastUpdatePostDateStruct: dateStruct }),
        sponsorCollaboratorsModule: z.object({ leadSponsor: z.object({ name: z.string() }) }).optional(),
      }),
    }),
  ),
});
export function trialDocument(s: z.infer<typeof trials>["studies"][number]): DocumentInput {
  const p = s.protocolSection,
    st = p.statusModule,
    due = st.primaryCompletionDateStruct,
    id = p.identificationModule.nctId;
  return {
    externalId: id,
    title: `Clinical trial registry: ${plain(p.identificationModule.briefTitle, 300)}`,
    url: `https://clinicaltrials.gov/study/${id}`,
    subject: id,
    publishedAt: null,
    publishedDate: st.lastUpdatePostDateStruct?.date ?? null,
    tz: null,
    excerpt: `Sponsor: ${plain(p.sponsorCollaboratorsModule?.leadSponsor.name, 200) || "unknown"}. Registry status: ${st.overallStatus}. Primary completion: ${due ? `${due.date} (${due.type === "ACTUAL" ? "actual" : "projected"})` : "unknown"}. Results posted: ${s.hasResults ? "yes" : "no"}. Completion is not a result, and a result is not an approval.`,
  };
}
/** Companies that register their trials under another name. */
const SPONSOR: Record<string, string> = { moderna: "ModernaTX", merck: "Merck Sharp & Dohme", "johnson johnson": "Janssen" };
export function sponsorOf(company: string): string {
  const key = companyKey(company).replace(/ and$/, "");
  return SPONSOR[key] ?? key;
}
/** The registry's search is loose, so the lead sponsor must be this company or say it belongs to it. */
export function leads(sponsor: string, lead: string): boolean {
  const key = norm(sponsor);
  return new RegExp(`^${key}\\b|\\b(?:of|an?) ${key}\\b`).test(norm(lead));
}
const HALTED = /^(?:terminated|suspended|withdrawn)$/;
/** What changed between two readings of one trial, in plain words. A new sponsor spelling or a reworded title is not news. */
export function trialChange(before: string, after: string, study: string): { title: string; direction: "negative" | "unknown" } | null {
  const field = (t: string, re: RegExp) => re.exec(t)?.[1] ?? null,
    pair = (re: RegExp) => [field(before, re), field(after, re)] as const,
    say = (s: string) => s.toLowerCase().replaceAll("_", " "),
    [s0, s1] = pair(/Registry status: ([A-Z_]+)/),
    [d0, d1] = pair(/Primary completion: ([\d-]+)/),
    [r0, r1] = pair(/Results posted: (yes|no)/),
    news = [
      ...(r0 === "no" && r1 === "yes" ? ["results posted"] : []),
      ...(s0 && s1 && s0 !== s1 ? [`status changed from ${say(s0)} to ${say(s1)}`] : []),
      ...(d0 && d1 && d0 !== d1 ? [`main completion date moved from ${d0} to ${d1}`] : []),
    ];
  return news.length
    ? { title: `Clinical trial update: ${news.join(", ")}. ${study}`, direction: s1 && s0 !== s1 && HALTED.test(say(s1)) ? "negative" : "unknown" }
    : null;
}
const clinicaltrials: Adapter = {
  id: "clinicaltrials",
  label: "ClinicalTrials.gov",
  everyS: 300,
  priority: 7,
  needs: [],
  coverage: "Watched healthcare companies, each once a day. The first reading is a starting point, later changes become stories",
  terms: "Public domain registry",
  async run({ fetch, watches, cursor, now }) {
    const day = etDate(now),
      asked = Object.fromEntries(Object.entries((cursor.asked as Record<string, string>) ?? {}).filter(([, d]) => d === day)),
      waiting = watches.filter((w) => !asked[w.issuerId]),
      docs: DocumentInput[] = [];
    let bytes = 0;
    // Two companies a pass, because each new trial is stored separately and the first day brings hundreds.
    for (const w of waiting.slice(0, 2)) {
      const sponsor = sponsorOf(w.name),
        q = new URLSearchParams({
          "query.lead": sponsor,
          pageSize: "25",
          sort: "LastUpdatePostDate:desc",
          fields: "NCTId,BriefTitle,OverallStatus,LastUpdatePostDate,PrimaryCompletionDate,LeadSponsorName,HasResults",
        });
      const r = await fetch(`https://clinicaltrials.gov/api/v2/studies?${q}`);
      bytes += r.bytes;
      for (const s of parseJson(r.body, trials).studies)
        if (leads(sponsor, s.protocolSection.sponsorCollaboratorsModule?.leadSponsor.name ?? "")) {
          const d = trialDocument(s);
          docs.push({
            ...d,
            issuerIds: [w.issuerId],
            changed: (before) => trialChange(before, d.excerpt, plain(s.protocolSection.identificationModule.briefTitle, 300)),
          });
        }
      asked[w.issuerId] = day;
    }
    return {
      documents: { clinicaltrials: docs },
      bytes,
      records: docs.length,
      cursor: { asked },
      unchanged: !waiting.length,
      ...(waiting.length > 2 ? {} : { againS: 3_600 }),
    };
  },
};
export const PUBLIC_ADAPTERS = [halts, directory, announcements, hackernews, apewisdom, clinicaltrials];
