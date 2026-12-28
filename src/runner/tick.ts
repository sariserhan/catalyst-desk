import { businessLinks, nameIndex, reportText, type Names } from "@/domain/links";
import { THEMES } from "@/domain/themes";
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { subjectsOf } from "@/domain/identity";
import { gatherResults, weekOf, type Result } from "@/domain/results";
import { addDays, etDate, etInstant, marketState, sessionFor, settledSession } from "@/domain/time";
import { applyBatch, ensureSessions } from "@/engine/apply";
import { arrivals, dueShadow, nothingNew, runCycle, type Round } from "@/engine/cycle";
import { currentConfig } from "@/engine/evaluate";
import { alert } from "@/engine/journal";
import { awaitsEligibility, loadSessions, refreshEligibility } from "@/engine/market";
import { loadAliases, recheckMatches } from "@/engine/ingest";
import { ensureAccounts } from "@/engine/shadow";
import { liveSymbols } from "@/engine/watchlist";
import { ProviderError, safeFetch, type Fetcher } from "@/providers/http";
import { adanos, KEYED_ADAPTERS } from "@/providers/keyed";
import { FEEDS, PUBLIC_ADAPTERS } from "@/providers/public";
import { MARKET_ADAPTERS } from "@/providers/market";
import {
  bigInvestors,
  boughtTogether,
  congress,
  fedTone,
  fundTable,
  insiderTotals,
  insiderTrades,
  marketMood,
  marketSummary,
  moodMovers,
  optionBets,
  placePosts,
  published,
  posts,
  products,
  sentisense,
  stockTable,
  topStories,
} from "@/providers/sentisense";
import { reportedQuarter } from "@/domain/market";
import { gather, type CongressTrade } from "@/domain/trades";
import type { Adapter, Batch, Context, FeedRow, FocusRow } from "@/providers/types";
import { cached, recordTransfer, type Db } from "@/server/db";
import { rank } from "@/domain/talk";
import { shown } from "@/server/market";
import { talk } from "@/server/talk";
import type { Env } from "@/server/env";
import { marketWatch } from "@/server/local-model";
import { acquire, release } from "./lease";
import { lookupsLeft, reserve, scansRemaining, settle } from "./quota";

export const ADAPTERS: Adapter[] = [...PUBLIC_ADAPTERS, ...KEYED_ADAPTERS, ...MARKET_ADAPTERS].sort((a, b) => a.priority - b.priority);
export const HOLDER = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
export interface TickOptions {
  now: Date;
  deadline: number;
  env: Env;
  fetch?: Fetcher;
  only?: string[];
  force?: boolean;
  holder?: string;
  symbols?: string[];
  /** Time in ms that judging stories always gets once the data is loaded. Only for a runner nobody stops at the deadline. */
  least?: number;
}
export interface TickResult {
  ran: Record<string, string>;
  skipped?: string;
  /** Nothing new had arrived since the last full round, so stored data was not read again. */
  quiet?: boolean;
  evaluated: number;
}
/** The last full round of this process, for each database it uses. */
const rounds = new WeakMap<Db, Round>();

export async function registerSources(sql: Db) {
  const rows = [
    ...FEEDS.map((f) => ({
      id: f.id,
      connector: "announcements",
      name: f.name,
      tier: "primary",
      url: f.url,
      industry: f.industry,
      retention_days: null as number | null,
    })),
    ...[
      ["sec", "sec", "SEC EDGAR", "primary", null],
      ["hackernews", "hackernews", "Hacker News", "social", 30],
      ["bluesky", "jetstream", "Bluesky posts", "social", 30],
      ["finnhub", "finnhub", "Finnhub news", "accountable", 90],
      ["sam", "sam", "SAM.gov", "primary", null],
      ["clinicaltrials", "clinicaltrials", "ClinicalTrials.gov", "primary", null],
      ["manual", "manual", "Added by you", "owner", null],
      ["ape:all-stocks", "apewisdom", "ApeWisdom stock subreddits", "aggregate", 90],
      ["ape:wallstreetbets", "apewisdom", "ApeWisdom wallstreetbets", "aggregate", 90],
      ["adanos:reddit", "adanos", "Adanos Reddit", "aggregate", 90],
      ["adanos:x", "adanos", "Adanos X", "aggregate", 90],
      ["sentisense", "sentisense", "SentiSense", "aggregate", 90],
      ["sentisense:movers", "sentisense", "SentiSense mood changes", "aggregate", 90],
      ["sentisense:posts", "sentisense", "SentiSense post links", "aggregate", 30],
      ["sentisense:owners", "sentisense", "SentiSense insider and Congress trades", "aggregate", 90],
    ].map(([id, connector, name, tier, days]) => ({
      id: id as string,
      connector: connector as string,
      name: name as string,
      tier: tier as string,
      url: null as string | null,
      industry: null as string | null,
      retention_days: days as number | null,
    })),
  ];
  await sql`insert into desk.sources ${sql(rows)} on conflict (id) do nothing`;
  await sql`insert into desk.connectors ${sql([...ADAPTERS.map((a) => ({ id: a.id, coverage: a.coverage })), { id: "adanos", coverage: "Two scans a day of X and Reddit, plus a few lookups a day" }, { id: "sentisense", coverage: "Market mood and summary, top stories, newest posts, insider and Congress trades, and how much 12 stocks a day are talked about" }, { id: "jetstream", coverage: "Bluesky posts that name a tracked company, while the worker runs" }])} on conflict (id) do update set coverage = excluded.coverage where connectors.coverage is distinct from excluded.coverage`;
}
/** Backoff doubles from one minute to six hours, with jitter, and never undercuts Retry-After. */
export function backoffS(failures: number, retryAfterS = 0, random = Math.random()): number {
  return Math.max(retryAfterS, Math.min(21_600, 60 * 2 ** Math.min(failures - 1, 9)) * (0.8 + random * 0.4));
}
async function guarded(
  sql: Db,
  id: string,
  everyS: number,
  o: TickOptions,
  work: () => Promise<{ records: number; bytes: number; unchanged?: boolean; againS?: number; notes?: string[]; cursor?: Record<string, unknown> }>,
): Promise<string> {
  const [run] = await sql<{ id: string }[]>`insert into desk.fetch_runs (connector, started_at, status) values (${id}, ${o.now}, 'running') returning id`;
  try {
    const r = await work(),
      status = r.unchanged ? "unchanged" : r.records ? "ok" : "empty";
    await sql`update desk.fetch_runs set status = ${status}, records = ${r.records}, bytes = ${r.bytes}, finished_at = ${new Date()} where id = ${run!.id}`;
    await sql`update desk.connectors set last_attempt = ${o.now}, last_success = ${o.now}, last_observation = case when ${r.records > 0} then ${o.now}::timestamptz else last_observation end, failures = 0, circuit_until = null, error_kind = ${r.notes?.length ? "partial" : null}, error = ${r.notes?.slice(0, 5).join("; ") || null},
      cursor = coalesce(${r.cursor ? sql.json(r.cursor as never) : null}, cursor), next_due = ${new Date(+o.now + (r.againS ?? everyS) * 1000 * (0.97 + Math.random() * 0.06))} where id = ${id}`;
    return status;
  } catch (e) {
    const p = e instanceof ProviderError ? e : null,
      kind = p?.kind ?? "internal",
      [c] = await sql<{ failures: number }[]>`select failures from desk.connectors where id = ${id}`,
      failures = (c?.failures ?? 0) + 1,
      wait = new Date(+o.now + backoffS(failures, p?.retryAfterS) * 1000);
    await sql`update desk.fetch_runs set status = ${kind === "denied" ? "denied" : "failed"}, error_kind = ${kind}, finished_at = ${new Date()} where id = ${run!.id}`;
    await sql`update desk.connectors set last_attempt = ${o.now}, failures = ${failures}, error_kind = ${kind}, error = ${p?.message ?? "internal error"}, next_due = ${wait}, circuit_until = ${failures >= 5 ? wait : null} where id = ${id}`;
    if (!p) console.error(`[${id}]`, (e as Error).message);
    return `failed:${kind}`;
  }
}
export async function databaseMb(sql: Db): Promise<number> {
  const [r] = await sql<{ b: string }[]>`select pg_database_size(current_database()) b`;
  return Number(r!.b) / 1_048_576;
}
/** Removes expendable data only. Journals, decisions and evaluation records are never candidates. */
export async function compact(sql: Db, now: Date, pressure: number) {
  const ago = (d: number) => new Date(+now - d * 86_400_000),
    tight = pressure >= 0.8;
  await sql`delete from desk.quotes where at < ${ago(tight ? 1 : 4)} and not exists (select 1 from desk.fills f where f.observed_at = quotes.at)`;
  await sql`delete from desk.intraday_bars where session_date < ${etDate(ago(tight ? 36 : 45))}`;
  await sql`delete from desk.fetch_runs where started_at < ${ago(tight ? 3 : 14)}`;
  await sql`delete from desk.attention where at < ${ago(tight ? 14 : 60)}`;
  // Post extracts are other people's words, so they are kept for a month at most.
  await sql`update desk.attention set detail = detail - 'extracts' - 'headlines' - 'links' where at < ${ago(30)} and detail ?| array['extracts','headlines','links']`;
  await sql`delete from desk.analyses where at < ${ago(tight ? 7 : 45)}`;
  await sql`delete from desk.jobs where status in ('done','failed') and run_after < ${ago(7)}`;
  await sql`update desk.documents set title = '[expired]', excerpt = '', author = null, url = null, deleted_at = ${now} where expires_at <= ${now} and deleted_at is null`;
}
/** Whose turn it is for a scarce lookup: unproven stories first, then what the owner pinned, then the newest news. */
const URGENT = (sql: Db) =>
  sql`e.stage in ('unverified','reported','disputed') desc, exists (select 1 from desk.watchlist w where w.instrument_id = i.id and w.pinned) desc, e.last_material_at desc`;
/**
 * Weekday hours only, because the service updates four times each weekday. The cap is below the free plan's 1,000 a month.
 * 40 calls a weekday is at most 920 a month: 7 stocks, 2 lists of links to posts, insider and Congress trades for 1 single stock (2 calls), and 29 for the
 * lists every page shares, counted below. The two weekly lists only cost a call on the day they are read.
 */
const TALK = { cap: 950, stocks: 7, links: 2, owners: 1, perPass: 2, fromHour: 8, toHour: 20 };
/** The hours at which each list is read. */
const LISTS = {
  mood: [8, 16],
  stories: [8, 11, 14, 17],
  movers: [8],
  stocks: [9, 17],
  etfs: [17],
  results: [9, 17],
  summary: [10, 17],
  products: [10],
  options: [10],
  insiders: [9],
  together: [9],
  congress: [9],
  x: [9, 13, 17],
  reddit: [9, 13, 17],
  substack: [12],
  youtube: [12],
  fed: [11],
  flows: [11],
};
type Listed = keyof typeof LISTS;
/** These change once a week or once a quarter, so a stored one is good for six days. */
const WEEKLY: Partial<Record<Listed, string>> = { fed: "economy:fed", flows: "market:flows" };
async function runSentisense(sql: Db, o: TickOptions, ctx: Context): Promise<string | null> {
  if (!o.env.SENTISENSE_API_KEY) return null;
  const [c] = await sql<
    { cursor: { asked?: Record<string, string> }; paused: boolean; next_due: Date | null; circuit_until: Date | null }[]
  >`select cursor, paused, next_due, circuit_until from desk.connectors where id = 'sentisense'`;
  if (!c || c.paused || (c.circuit_until && c.circuit_until > o.now) || (c.next_due && c.next_due > o.now && !(o.force && o.only))) return null;
  const day = etDate(o.now),
    hour = (+o.now - +etInstant(day, 0)) / 3_600_000;
  if (!o.force && (!sessionFor(day) || hour < TALK.fromHour || hour >= TALK.toHour)) return null;
  const fresh = new Set(
    (
      await sql<
        { key: string }[]
      >`select key from desk.settings where key = any(${Object.values(WEEKLY)}) and updated_at > ${new Date(+o.now - 6 * 86_400_000)}`
    ).map((x) => x.key),
  );
  // What was already asked for today. Names starting with # are lists rather than stocks.
  const asked = Object.fromEntries(Object.entries(c.cursor.asked ?? {}).filter(([, d]) => d === day)),
    names = Object.keys(asked),
    stocks = names.filter((n) => !n.startsWith("#")),
    due = (what: Listed) => {
      const h = LISTS[what].findLast((x) => x <= hour) ?? (o.force ? 0 : null);
      return h === null || asked[`#${what}:${h}`] || fresh.has(WEEKLY[what] ?? "") ? [] : [{ what, key: `#${what}:${h}` }];
    },
    lists = (Object.keys(LISTS) as Listed[]).flatMap(due),
    room = Math.min(TALK.perPass, TALK.stocks - stocks.length);
  const rows = await talk(sql, o.now),
    { loud } = rank(rows),
    linked = loud.find((r) => !asked[`#links:${r.symbol}`]),
    links = names.filter((n) => n.startsWith("#links:")).length < TALK.links && linked ? [linked.symbol] : [];
  // Who trades a stock changes slowly, so each one is read once a week: pinned stocks first, then the loudest.
  const recent = new Set(
      (
        await sql<
          { symbol: string }[]
        >`select i.symbol from desk.attention a join desk.instruments i on i.issuer_id = a.issuer_id and i.valid_to is null where a.source_id = 'sentisense:owners' and a.at > ${new Date(+o.now - 7 * 86_400_000)}`
      ).map((r) => r.symbol),
    ),
    pinned = await sql<
      { symbol: string }[]
    >`select i.symbol from desk.watchlist w join desk.instruments i on i.id = w.instrument_id and i.valid_to is null where w.pinned order by w.added_at`,
    owned = [...pinned, ...loud].map((r) => r.symbol).find((s) => !recent.has(s) && !asked[`#owners:${s}`]),
    owners = names.filter((n) => n.startsWith("#owners:")).length < TALK.owners && owned ? [owned] : [];
  // Stories, stocks people suddenly talk about, and stocks whose mood swung take turns. Unproven stories and pinned stocks lead the first group.
  const stories =
      room > 0
        ? await sql<{ symbol: string }[]>`select x.symbol from (
              select i.symbol, row_number() over (order by ${URGENT(sql)}) turn from desk.events e join lateral (select id, symbol from desk.instruments where issuer_id = e.issuer_id and valid_to is null and security_type in ('common','adr') order by security_type = 'common' desc, length(symbol), symbol limit 1) i on true where e.stage in ('unverified','reported','confirmed','disputed') and e.last_material_at > ${new Date(+o.now - 5 * 86_400_000)}
              union all select symbol, 1.5 from desk.watchlist w join desk.instruments i on i.id = w.instrument_id and i.valid_to is null where w.pinned
            ) x where x.symbol <> all(${stocks}) group by x.symbol order by min(x.turn), x.symbol limit ${room}`
        : [],
    swung =
      room > 0
        ? await sql<
            { symbol: string }[]
          >`select i.symbol from desk.attention a join desk.instruments i on i.issuer_id = a.issuer_id and i.valid_to is null and i.security_type in ('common','adr')
            where a.source_id = 'sentisense:movers' and a.at > ${new Date(+o.now - 4 * 86_400_000)} and i.symbol <> all(${stocks}) order by a.at desc, abs((a.detail->>'week')::int - (a.detail->>'month')::int) desc limit ${room}`
        : [],
    rising = loud.filter((r) => !asked[r.symbol]),
    picks = [...new Set(Array.from({ length: Math.max(0, room) }, (_, i) => [stories[i]?.symbol, rising[i]?.symbol, swung[i]?.symbol]).flat())]
      .filter((x): x is string => !!x)
      .slice(0, Math.max(0, room));
  if (!picks.length && !lists.length && !links.length && !owners.length) return null;
  return guarded(sql, "sentisense", 3_600, o, async () => {
    // Record the names first: a crash must not ask for them again.
    for (const k of [...lists.map((l) => l.key), ...links.map((s) => `#links:${s}`), ...owners.map((s) => `#owners:${s}`), ...picks]) asked[k] = day;
    await sql`update desk.connectors set cursor = ${sql.json({ asked })} where id = 'sentisense'`;
    const total = { records: 0, bytes: 0 },
      notes: string[] = [];
    const store = async (attention: NonNullable<Batch["attention"]>) => {
        if (attention.length) await applyBatch(sql, { attention, records: attention.length, bytes: 0 }, o.now);
        total.records += attention.length;
      },
      keep = async (key: string, value: unknown) => {
        await sql`insert into desk.settings values (${key}, ${sql.json(value as never)}, ${o.now}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
        total.records++;
      };
    const place = (key: string, name: Parameters<typeof placePosts>[1]) => async () => {
      const r = await placePosts(ctx, name);
      total.bytes += r.bytes;
      if (r.list.length) await keep(`feed:${key}`, r.list);
    };
    const read: Record<Listed, () => Promise<void>> = {
      x: place("x", "X"),
      reddit: place("reddit", "REDDIT"),
      substack: place("substack", "SUBSTACK"),
      youtube: place("youtube", "YOUTUBE"),
      summary: async () => {
        const r = await marketSummary(ctx);
        total.bytes += r.bytes;
        await keep("market:summary", r.summary);
      },
      stocks: async () => {
        const r = await stockTable(ctx);
        total.bytes += r.bytes;
        if (r.list.length) await keep("market:stocks", r.list);
      },
      etfs: async () => {
        const r = await fundTable(ctx);
        total.bytes += r.bytes;
        if (r.list.length) await keep("market:etfs", r.list);
      },
      results: async () => {
        // The free plan answers for the week the first day falls in. Friday's late reports are complete by Monday morning.
        const [old] = await sql<{ value: Result[] }[]>`select value from desk.settings where key = 'results:sentisense'`,
          monday = weekOf(day)[0]!,
          back = !old || (day === monday && hour < 12),
          r = await published(ctx, addDays(monday, back ? -7 : 0), addDays(monday, back ? -1 : 6));
        total.bytes += r.bytes;
        await keep("results:sentisense", gatherResults(old?.value ?? [], r.list, day));
      },
      products: async () => {
        const r = await products(ctx);
        total.bytes += r.bytes;
        if (r.list.length) await keep("market:products", r.list);
      },
      options: async () => {
        const r = await optionBets(ctx);
        total.bytes += r.bytes;
        await keep("market:options", r.bets);
      },
      fed: async () => {
        const r = await fedTone(ctx);
        total.bytes += r.bytes;
        await keep("economy:fed", r.tone);
      },
      flows: async () => {
        const r = await bigInvestors(ctx, reportedQuarter(day));
        total.bytes += r.bytes;
        if (r.flows.into.length) await keep("market:flows", r.flows);
      },
      mood: async () => {
        const r = await marketMood(ctx, o.now);
        total.bytes += r.bytes;
        await keep("talk:mood", r.mood);
      },
      stories: async () => {
        const r = await topStories(ctx);
        total.bytes += r.bytes;
        if (r.stories.length) await keep("talk:stories", { at: o.now.toISOString(), list: r.stories });
      },
      movers: async () => {
        const r = await moodMovers(ctx);
        total.bytes += r.bytes;
        await store(r.rows);
      },
      insiders: async () => {
        const r = await insiderTotals(ctx);
        total.bytes += r.bytes;
        await keep("trades:insiders", { buys: r.buys, sells: r.sells });
      },
      together: async () => {
        const r = await boughtTogether(ctx);
        total.bytes += r.bytes;
        await keep("trades:together", r.list);
      },
      congress: async () => {
        const r = await congress(ctx),
          [old] = await sql<{ value: CongressTrade[] }[]>`select value from desk.settings where key = 'trades:congress'`;
        total.bytes += r.bytes;
        await keep("trades:congress", gather(old?.value ?? [], r.list, etDate(new Date(+o.now - 90 * 86_400_000))));
      },
    };
    // Two calls for one stock. The first waits here until the second is in, so a stock is never stored half read.
    const half: { insiders?: Awaited<ReturnType<typeof insiderTrades>>["list"] } = {},
      ownersOf = (symbol: string) => [
        async () => {
          const r = await insiderTrades(ctx, symbol);
          total.bytes += r.bytes;
          half.insiders = r.list;
        },
        async () => {
          const r = await congress(ctx, symbol);
          total.bytes += r.bytes;
          if (half.insiders)
            await store([
              {
                source: "sentisense:owners",
                symbol,
                mentions: null,
                rank: null,
                upvotes: null,
                priorMentions: null,
                priorRank: null,
                detail: { insiders: half.insiders, congress: r.list },
              },
            ]);
        },
      ];
    const one = async (get: typeof sentisense, symbol: string) => {
      const r = await get(ctx, symbol);
      total.bytes += r.bytes;
      await store(r.row ? [r.row] : []);
    };
    for (const work of [
      ...lists.map((l) => read[l.what]),
      ...picks.map((s) => () => one(sentisense, s)),
      ...links.map((s) => () => one(posts, s)),
      ...owners.flatMap(ownersOf),
    ]) {
      const r = await reserve(sql, { provider: "sentisense", cap: TALK.cap, cost: 1, purpose: "scan", now: o.now });
      if (!r) {
        notes.push("the free allowance is used up");
        break;
      }
      try {
        await work();
      } catch (e) {
        // One reply in an unknown shape must not cost the others their turn.
        if (!(e instanceof ProviderError) || e.kind !== "malformed") throw e;
        notes.push(e.message);
      } finally {
        await settle(sql, r);
      }
    }
    return { ...total, notes, cursor: { asked } };
  });
}
async function runAdanos(sql: Db, o: TickOptions, ctx: Context): Promise<string | null> {
  if (!o.env.ADANOS_API_KEY) return null;
  const [c] = await sql<
    { cursor: { slots?: string[] }; paused: boolean; next_due: Date | null; circuit_until: Date | null }[]
  >`select cursor, paused, next_due, circuit_until from desk.connectors where id = 'adanos'`;
  if (!c || c.paused || (c.circuit_until && c.circuit_until > o.now) || (c.next_due && c.next_due > o.now)) return null;
  const s = sessionFor(etDate(o.now)),
    slot = !s
      ? null
      : o.now >= new Date(+s.openAt - 3600_000) && o.now < s.openAt
        ? "pre"
        : o.now >= new Date(+s.openAt + 4.5 * 3600_000) && o.now < s.closeAt
          ? "pm"
          : null,
    key = slot && `${etDate(o.now)}:${slot}`,
    scan = key && !c.cursor.slots?.includes(key);
  const [b] = await sql<
      { window_end: Date; provider_reset: Date | null }[]
    >`select window_end, provider_reset from desk.quota_buckets where provider = 'adanos'`,
    windowEnd = b?.provider_reset && b.provider_reset > o.now ? b.provider_reset : new Date(+o.now + 31 * 86_400_000),
    held = scansRemaining(o.now, windowEnd),
    // A lookup the owner asked for may go past the day's share, but never into what the scans need.
    left = scan ? 0 : await lookupsLeft(sql, { provider: "adanos", cap: o.env.ADANOS_WINDOW_CAP, now: o.now, windowEnd });
  // A recheck that waited a day is no longer about anything new.
  await sql`update desk.jobs set status = 'done' where kind = 'recheck' and status = 'queued' and run_after < ${new Date(+o.now - 86_400_000)}`;
  const [job] = scan
    ? []
    : await sql<
        { id: string; symbol: string }[]
      >`select j.id, i.symbol from desk.jobs j join desk.events e on e.id = (j.payload->>'eventId')::bigint join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null where j.kind = 'recheck' and j.status = 'queued' and j.run_after <= ${o.now} ${o.symbols ? sql`and i.symbol = any(${o.symbols})` : sql``}
        and (j.priority = 0 or (${left > 0} and not exists (select 1 from desk.attention a where a.source_id like 'adanos:%' and a.issuer_id = e.issuer_id and a.at > ${new Date(+o.now - 20 * 3600_000)}))) order by j.priority, ${URGENT(sql)}, j.run_after limit 1`;
  if (!scan && !job) return null;
  return guarded(sql, "adanos", 60, o, async () => {
    // Record the slot first: a crash must not repeat a scan.
    const cursor = scan ? { slots: [...(c.cursor.slots ?? []), key!].slice(-8) } : c.cursor;
    if (scan) await sql`update desk.connectors set cursor = ${sql.json(cursor)} where id = 'adanos'`;
    let records = 0,
      bytes = 0;
    const notes: string[] = [];
    for (const platform of ["reddit", "x"] as const) {
      const r = await reserve(sql, {
        provider: "adanos",
        cap: o.env.ADANOS_WINDOW_CAP,
        cost: 1,
        purpose: scan ? "scan" : "investigation",
        now: o.now,
        reserveForScans: held,
      });
      if (!r) {
        notes.push("free allowance is reserved or used up");
        break;
      }
      let headers: Record<string, string> | undefined;
      try {
        const got = await adanos(ctx, platform, job?.symbol);
        headers = got.headers;
        records += got.rows.length;
        bytes += got.bytes;
        await applyBatch(sql, { attention: got.rows, records: got.rows.length, bytes: got.bytes }, o.now);
      } finally {
        await settle(sql, r, headers);
      }
    }
    if (job) await sql`update desk.jobs set status = 'done', attempts = attempts + 1 where id = ${job.id}`;
    return { records, bytes, notes, cursor };
  });
}
/** One finite pass, shared by the worker, the CLI, manual refresh and the hosted schedule. */
export async function tick(sql: Db, o: TickOptions): Promise<TickResult> {
  const holder = o.holder ?? HOLDER,
    ran: Record<string, string> = {},
    began = Date.now(),
    arrived = () => new Date(+o.now + Date.now() - began);
  let at = o.now;
  if (!(await acquire(sql, "runner", holder, Math.max(30, (o.deadline - Date.now()) / 1000 + 30))))
    return { ran, skipped: "another runner is active", evaluated: 0 };
  try {
    await registerSources(sql);
    const [beat] = await sql<{ value: { at: string } }[]>`select value from desk.settings where key = 'heartbeat'`,
      last = beat ? new Date(beat.value.at) : null;
    if (last && +o.now - +last > 10 * 60_000)
      await sql`insert into desk.coverage_gaps (stream, from_at, to_at, reason) values ('runner', ${last}, ${o.now}, 'runner was not active')`;
    await sql`insert into desk.settings values ('heartbeat', ${sql.json({ at: o.now.toISOString(), holder })}, ${o.now}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
    const cfg = await currentConfig(sql, o.now);
    await ensureAccounts(sql, cfg.params);
    await ensureSessions(sql, o.now);
    const pressure = (await databaseMb(sql)) / o.env.DB_BUDGET_MB,
      day = etDate(o.now),
      [kept] = await sql<{ value: string }[]>`select value from desk.settings where key = 'compacted'`;
    if (kept?.value !== day || pressure >= 0.8) {
      await compact(sql, o.now, pressure);
      await sql`insert into desk.settings values ('compacted', ${sql.json(day)}, ${o.now}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
    }
    if (pressure >= 0.8)
      await alert(
        sql,
        {
          key: `storage:${pressure >= 1 ? "full" : pressure >= 0.9 ? "90" : "80"}:${day}`,
          kind: "storage",
          severity: pressure >= 0.9 ? "urgent" : "notice",
          title: `Database is at ${Math.round(pressure * 100)}% of its budget`,
          body: pressure >= 1 ? "Nonessential collection is paused." : "Older expendable data is being compacted.",
        },
        o.now,
      );
    const again = await recheckMatches(sql, o.now);
    if (again.dropped || again.withdrawn)
      console.log(`stored events reviewed: ${again.dropped} links dropped, ${again.linked} added, ${again.withdrawn} events withdrawn`);
    if (o.env.ENABLE_COLLECTION || o.force) {
      const state = marketState(o.now, await loadSessions(sql, o.now)),
        rows = new Map(
          (
            await sql<
              { id: string; enabled: boolean; paused: boolean; next_due: Date | null; circuit_until: Date | null }[]
            >`select id, enabled, paused, next_due, circuit_until from desk.connectors`
          ).map((r) => [r.id, r]),
        );
      const live = [...new Set([...(o.symbols ?? []), ...(await liveSymbols(sql))])].slice(0, 30),
        feeds = await cached<FeedRow[]>(
          sql,
          "feeds",
          () =>
            sql`select id, name, url, issuer_id as "issuerId" from desk.sources where connector = 'announcements' and enabled and url is not null order by id`,
        ),
        listed = await cached<{ symbol: string; cik: string | null }[]>(
          sql,
          "listed",
          () =>
            sql`select i.symbol, s.cik from desk.instruments i join desk.issuers s on s.id = i.issuer_id left join desk.watchlist w on w.instrument_id = i.id where i.valid_to is null and (w.instrument_id is not null or i.is_benchmark) order by i.is_benchmark desc, w.priority desc nulls last, i.symbol limit 180`,
        );
      const common = await cached<{ cik: string | null; symbol: string }[]>(
          sql,
          "common",
          () =>
            sql`select s.cik, i.symbol from desk.issuers s join desk.instruments i on i.issuer_id = s.id where i.security_type in ('common','adr') and i.valid_to is null order by i.symbol, s.cik`,
        ),
        watched = await sql<
          { issuerId: string; name: string }[]
        >`select s.id "issuerId", s.name from desk.watchlist w join desk.instruments i on i.id = w.instrument_id join desk.issuers s on s.id = i.issuer_id where s.sector = 'Healthcare'
          group by s.id order by bool_or(w.pinned) desc, s.industry = any(${THEMES.Biotech!.sic!}) desc nulls last, s.id limit 40`;
      const focus = await cached<(FocusRow & { bare: boolean })[]>(
          sql,
          "focus",
          () => sql`select i.symbol, s.cik, s.market_cap_as_of::text "capAsOf", s.industry is null bare from desk.issuers s join desk.instruments i on i.issuer_id = s.id and i.valid_to is null and i.security_type in ('common','adr')
          left join desk.watchlist w on w.instrument_id = i.id left join desk.eligibility g on g.instrument_id = i.id and g.eligible and g.as_of = (select max(as_of) from desk.eligibility)
          where w.instrument_id is not null or g.instrument_id is not null order by w.instrument_id is null, g.median_dollar_volume desc nulls last, i.symbol`,
        ),
        // Names not yet in the screen, foreign share certificates and new listings are sized too. A map of the largest companies without them would be wrong.
        others = await cached<FocusRow[]>(
          sql,
          "others",
          () => sql`select i.symbol, s.cik, s.market_cap_as_of::text "capAsOf" from desk.issuers s join desk.instruments i on i.issuer_id = s.id and i.valid_to is null
          where s.kind <> 'fund' and (i.security_type = 'unknown' or i.stated_type in ('common','adr','unit') or (i.security_type in ('common','adr','unit') and exists (select 1 from desk.daily_bars b where b.instrument_id = i.id))) order by i.symbol`,
        ),
        untyped = await cached<{ symbol: string }[]>(
          sql,
          "untyped",
          () => sql`select symbol from desk.instruments where valid_to is null and (security_type = 'unknown' or stated_type is not null) order by symbol`,
        ),
        bare = await cached<{ cik: string }[]>(
          sql,
          "bare",
          () => sql`select s.cik from desk.issuers s where s.cik is not null and s.industry is null and s.kind <> 'fund' order by s.cik limit 100`,
        ),
        aliases = await loadAliases(sql);
      let names: Names | undefined;
      const base = {
        focus: [...focus],
        sized: [...focus, ...others.filter((x) => !focus.some((f) => f.symbol === x.symbol))],
        untyped: untyped.map((x) => x.symbol),
        unprofiled: [...new Set([...focus.flatMap((f) => (f.bare && f.cik ? [f.cik] : [])), ...bare.map((b) => b.cik)])],
        mentions: (t: string) => subjectsOf(t, "", aliases, false).some((m) => m.status === "linked"),
        named: (report: string) => businessLinks(reportText(report), (names ??= nameIndex(aliases)), ""),
        busy: state.phase === "open",
        fetch: o.fetch ?? safeFetch,
        env: o.env,
        now: o.now,
        deadline: o.deadline,
        watches: [...watched],
        feeds: [...feeds],
        screen: { price: cfg.params.minPrice, dollarVolume: cfg.params.minDollarVolume },
      };
      const due = ADAPTERS.filter((a) => {
        const r = rows.get(a.id);
        if (!r?.enabled || r.paused || a.needs.some((k) => !o.env[k]) || (o.only && !o.only.includes(a.id))) return false;
        if (r.circuit_until && r.circuit_until > o.now) return false;
        if (r.next_due && r.next_due > o.now && !(o.force && o.only)) return false;
        if (pressure >= 1 && a.priority > 1) return false;
        if (pressure >= 0.9 && a.priority >= 5) return false;
        return a.when === "session" ? state.phase === "open" || !!o.only : a.when === "weekday" ? sessionFor(day) !== null || !!o.only : true;
      });
      // Saved positions can be long, so only the sources about to run send theirs.
      const cursors = new Map(
        due.length
          ? (await sql<{ id: string; cursor: Record<string, unknown> }[]>`select id, cursor from desk.connectors where id = any(${due.map((a) => a.id)})`).map(
              (r) => [r.id, r.cursor],
            )
          : [],
      );
      const inNews = due.some((a) => a.id === "alpaca_news")
        ? (
            await sql<
              { symbol: string }[]
            >`select distinct i.symbol from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null and i.security_type in ('common','adr','unit')
              where e.stage <> 'superseded' and e.last_material_at > ${new Date(+o.now - 10 * 86_400_000)}
                and not exists (select 1 from desk.daily_bars b where b.instrument_id = i.id and b.session_date >= ${settledSession(o.now)} and not b.imported) order by 1 limit 100`
          ).map((x) => x.symbol)
        : [];
      // Risk inputs first, then the rest four at a time. A failure stays inside its own connector.
      for (const group of [
        due.filter((a) => a.priority <= 1),
        ...Array.from({ length: Math.ceil(due.filter((a) => a.priority > 1).length / 4) }, (_, i) => due.filter((a) => a.priority > 1).slice(i * 4, i * 4 + 4)),
      ]) {
        if (Date.now() > o.deadline - 2_000) break;
        await Promise.all(
          group.map(async (a) => {
            ran[a.id] = await guarded(sql, a.id, a.everyS, o, async () => {
              const names =
                  a.id === "alpaca_quotes"
                    ? live
                    : a.id === "alpaca_universe"
                      ? common.map((c) => c.symbol)
                      : a.id === "alpaca_news"
                        ? inNews
                        : a.id === "alpaca_market"
                          ? await shown(sql)
                          : listed.map((l) => l.symbol),
                ciks = [...new Set(common.flatMap((c) => c.cik ?? []))],
                b = await a.run({ ...base, cursor: cursors.get(a.id) ?? {}, symbols: names, ciks });
              // The newest quote is younger than the pass that asked for it, so it is judged by when it arrived.
              if (b.quotes?.length) at = arrived();
              await applyBatch(sql, b, b.quotes?.length ? at : o.now);
              // The SEC list only labels companies the directory has already supplied. On a first start both arrive together.
              if (a.id === "sec_map" && !(await sql`select 1 from desk.issuers where cik is not null limit 1`).length) return { ...b, againS: 60 };
              // Before the symbol directory arrives there is nothing to ask for, so look again shortly.
              return names.length || a.id === "alpaca_calendar" || a.id === "alpaca_news" || !a.id.startsWith("alpaca_") ? b : { ...b, againS: 60 };
            });
          }),
        );
      }
      if ((!o.only || o.only.includes("adanos")) && pressure < 0.9) {
        const r = await runAdanos(sql, o, { ...base, cursor: {}, symbols: [], ciks: [] });
        if (r) ran.adanos = r;
      }
      if ((!o.only || o.only.includes("sentisense")) && pressure < 0.9) {
        const r = await runSentisense(sql, o, { ...base, cursor: {}, symbols: [], ciks: [] });
        if (r) ran.sentisense = r;
      }
    }
    const sessions = await loadSessions(sql, o.now),
      done = sessions.filter((s) => s.closeAt <= o.now).at(-1)?.date;
    if (done && (await awaitsEligibility(sql, done, o.now))) await refreshEligibility(sql, o.now, cfg.params, cfg.id);
    const [mark] = await sql<{ at: Date }[]>`select max(at) at from desk.equity_marks`,
      shadow = dueShadow(mark?.at ?? null, o.now),
      now = marketState(at, sessions),
      phase = `${now.phase}|${now.session?.date ?? ""}|${done ?? ""}`,
      // Read before the round, so whatever arrives while it runs is seen next time.
      news = await arrivals(sql),
      before = rounds.get(sql);
    if (!o.force && !shadow && nothingNew(before, { ...news, phase, at, watching: marketWatch(at) })) return { ran, quiet: true, evaluated: 0 };
    // Forgotten until the round is finished, so one that fails or runs out of time is repeated.
    rounds.delete(sql);
    // Loading over a slow connection plus that extra time can outlast the first lease.
    if (o.least && !(await acquire(sql, "runner", holder, 150))) return { ran, skipped: "another runner took over", evaluated: 0 };
    const { evaluated, more } = await runCycle(sql, at, cfg, {
      since: before && last && before.at < last ? before.at : (last ?? new Date(+o.now - 60_000)),
      shadow,
      deadline: o.deadline,
      least: o.least,
    });
    if (!more) rounds.set(sql, { mark: news.mark, phase, at });
    return { ran, evaluated: evaluated.length };
  } finally {
    await recordTransfer(sql, o.now).catch(() => {});
    await release(sql, "runner", holder);
  }
}
