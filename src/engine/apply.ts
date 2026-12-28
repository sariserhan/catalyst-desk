import { KNOWN_AS, nameKey, norm } from "@/domain/identity";
import { etDate, etInstant, minutes, sessionsBetween, addDays } from "@/domain/time";
import type { Batch, BarRow } from "@/providers/types";
import type { Db, Tx } from "@/server/db";
import { ingestDocuments } from "./ingest";

export const SECTOR_ETF: Record<string, string> = {
  Technology: "XLK",
  Semiconductors: "SMH",
  Healthcare: "XLV",
  Energy: "XLE",
  Financials: "XLF",
  Industrials: "XLI",
  Defense: "ITA",
  Consumer: "XLY",
  Utilities: "XLU",
  Materials: "XLB",
  "Real estate": "XLRE",
  Communications: "XLC",
};
export function sectorFromSic(sic: string): string | null {
  const n = Number(sic),
    r = (a: number, b: number) => n >= a && n <= b;
  if (n === 3674) return "Semiconductors";
  if (r(2833, 2836) || r(3841, 3851) || r(8000, 8099) || n === 8731) return "Healthcare";
  if (r(3720, 3769) || n === 3812) return "Defense";
  if (r(3570, 3579) || r(7370, 7379) || r(3660, 3679)) return "Technology";
  if (r(1300, 1389) || r(2900, 2999)) return "Energy";
  if (r(6500, 6599) || n === 6798) return "Real estate";
  if (r(6000, 6799)) return "Financials";
  if (r(4900, 4991)) return "Utilities";
  if (r(4800, 4899) || r(7810, 7849)) return "Communications";
  if (r(1000, 1499) || r(2600, 2829) || r(3300, 3399)) return "Materials";
  if (r(5200, 5999) || r(2300, 2399) || r(3711, 3716) || r(7000, 7041)) return "Consumer";
  return r(1500, 4799) ? "Industrials" : null;
}
const chunk = <T>(xs: T[], n = 2000) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** The rule-based calendar fills any day the exchange feed has not supplied. */
export async function ensureSessions(sql: Db, now: Date) {
  const rows = sessionsBetween(addDays(etDate(now), -260), addDays(etDate(now), 60));
  await sql`insert into desk.sessions ${sql(rows.map((s) => ({ session_date: s.date, open_at: s.openAt, close_at: s.closeAt, early_close: s.earlyClose, source: "rules" })))} on conflict do nothing`;
}
/** Asks only for the symbols in hand. The full list is about 13,000 names, which is a lot to fetch from a hosted database each time. */
export async function instrumentIds(sql: Db, symbols: Iterable<string>): Promise<Map<string, string>> {
  const wanted = [...new Set(symbols)];
  if (!wanted.length) return new Map();
  return new Map(
    (await sql<{ symbol: string; id: string }[]>`select symbol, id from desk.instruments where valid_to is null and symbol = any(${wanted})`).map((r) => [
      r.symbol,
      r.id,
    ]),
  );
}
export async function applyBatch(sql: Db, b: Batch, now: Date): Promise<number[]> {
  if (b.directory?.length) await applyDirectory(sql, b.directory, now);
  if (b.ciks?.length)
    await sql.begin(async (tx) => {
      for (const rows of chunk(b.ciks!))
        await tx`with m as (select distinct on (x.cik) x.cik, i.issuer_id from jsonb_to_recordset(${tx.json(rows as never)}) as x(cik text, symbol text)
      join desk.instruments i on i.symbol = x.symbol and i.valid_to is null order by x.cik, length(x.symbol), x.symbol)
      update desk.issuers s set cik = m.cik from m where s.id = m.issuer_id and s.cik is null and not exists (select 1 from desk.issuers o where o.cik = m.cik)`;
      // Share classes of one filer belong to one issuer.
      for (const rows of chunk(b.ciks!))
        await tx`update desk.instruments i set issuer_id = s.id from jsonb_to_recordset(${tx.json(rows as never)}) as x(cik text, symbol text)
      join desk.issuers s on s.cik = x.cik where i.symbol = x.symbol and i.valid_to is null and i.issuer_id <> s.id`;
      // A class that moved takes its ticker, and anything already written about it, to the issuer it now belongs to.
      const moved = await tx<
        { was: string; now_at: string }[]
      >`select distinct on (a.issuer_id) a.issuer_id was, i.issuer_id now_at from desk.aliases a join desk.instruments i on i.symbol = a.value and i.valid_to is null and i.issuer_id <> a.issuer_id
        where a.kind = 'symbol' and a.valid_to is null and not exists (select 1 from desk.instruments o where o.issuer_id = a.issuer_id and o.valid_to is null)`;
      for (const m of moved) {
        await tx`insert into desk.aliases (issuer_id, kind, value, norm, source, valid_from) select ${m.now_at}, kind, value, norm, source, ${now} from desk.aliases where issuer_id = ${m.was} and valid_to is null on conflict do nothing`;
        await tx`update desk.aliases set valid_to = ${now} where issuer_id = ${m.was} and valid_to is null`;
        await tx`insert into desk.document_issuers (document_id, issuer_id, method, status) select document_id, ${m.now_at}, method, status from desk.document_issuers where issuer_id = ${m.was} on conflict do nothing`;
        await tx`update desk.events e set issuer_id = ${m.now_at} where issuer_id = ${m.was} and not exists (select 1 from desk.events o where o.issuer_id = ${m.now_at} and o.family = e.family and o.subject_key = e.subject_key)`;
      }
    });
  for (const p of b.profiles ?? [])
    await sql`update desk.issuers set industry = ${p.sic ? `SIC ${p.sic}` : "Not assigned"}, sector = coalesce(${sectorFromSic(p.sic)}, sector), kind = case when ${p.sic} = '6770' then 'spac' else kind end where cik = ${p.cik}`;
  if (b.types?.length) await applyTypes(sql, b.types, now);
  else if (b.profiles?.length) await sql.begin((tx) => settleTypes(tx, now));
  // The provider calls some foreign values dollars when they are local money, so a foreign company's value stays unavailable.
  if (b.caps?.length)
    await sql`update desk.issuers s set market_cap = case when i.security_type <> 'adr' then x.value end, market_cap_as_of = x."asOf" from jsonb_to_recordset(${sql.json(b.caps as never)}) as x(symbol text, value numeric, "asOf" date), desk.instruments i where i.symbol = x.symbol and i.valid_to is null and s.id = i.issuer_id`;
  for (const [key, value] of Object.entries(b.lists ?? {}))
    await sql`insert into desk.settings values (${key}, ${sql.json(value as never)}, ${now}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
  if (b.earnings?.length) await applyEarnings(sql, b.earnings, now);
  if (b.links?.length) await applyLinks(sql, b.links, now);
  if (b.sessions?.length)
    await sql`insert into desk.sessions ${sql(b.sessions.map((s) => ({ session_date: s.date, open_at: s.openAt, close_at: s.closeAt, early_close: minutes(s.openAt, s.closeAt) < 390, source: "exchange" })))}
    on conflict (session_date) do update set open_at = excluded.open_at, close_at = excluded.close_at, early_close = excluded.early_close, source = excluded.source`;
  const ids = await instrumentIds(
    sql,
    [b.bars, b.actions, b.quotes, b.halts, b.attention].flatMap((rows) => (rows ?? []).map((r) => r.symbol)),
  );
  if (b.bars?.length) await applyBars(sql, b.bars, ids, now);
  // A split with a usable ratio is applied when prices are read. Anything else stays unresolved and blocks the stock.
  const actions = (b.actions ?? []).flatMap((a) =>
    ids.has(a.symbol)
      ? [
          {
            instrument_id: ids.get(a.symbol)!,
            kind: a.kind,
            ex_date: a.exDate,
            ratio: a.ratio,
            cash: a.cash,
            resolved: a.kind === "dividend" || (a.ratio !== null && a.ratio > 0),
            available_at: now,
          },
        ]
      : [],
  );
  for (const rows of chunk(actions)) await sql`insert into desk.corporate_actions ${sql(rows)} on conflict do nothing`;
  // The exchange's clock can run slightly ahead of this one. Anything further ahead is not believable.
  const quotes = (b.quotes ?? []).flatMap((q) =>
    ids.has(q.symbol) && +q.at <= +now + 5_000
      ? [{ instrument_id: ids.get(q.symbol)!, feed: q.feed, bid: q.bid, ask: q.ask, last: q.last, at: q.at > now ? now : q.at, received_at: now }]
      : [],
  );
  for (const rows of chunk(quotes)) await sql`insert into desk.quotes ${sql(rows)} on conflict do nothing`;
  if (b.halts?.length)
    await sql`insert into desk.halts ${sql(b.halts.map((h) => ({ symbol: h.symbol, instrument_id: ids.get(h.symbol) ?? null, code: h.code, halted_at: h.haltedAt, resume_at: h.resumeAt, observed_at: now })))}
    on conflict (symbol, halted_at) do update set resume_at = excluded.resume_at, code = excluded.code
      where (halts.resume_at, halts.code) is distinct from (excluded.resume_at, excluded.code)`;
  if (b.attention?.length)
    for (const a of b.attention)
      if (ids.has(a.symbol))
        await sql`insert into desk.attention (source_id, issuer_id, at, mentions, rank, upvotes, prior_mentions, prior_rank, detail)
    select ${a.source}, issuer_id, ${now}, ${a.mentions}, ${a.rank}, ${a.upvotes}, ${a.priorMentions}, ${a.priorRank}, ${sql.json(a.detail as never)} from desk.instruments where id = ${ids.get(a.symbol)!} on conflict do nothing`;
  for (const rows of chunk(b.facts ?? []))
    await sql`insert into desk.financial_facts (issuer_id, concept, period_start, period_end, value, unit, form, accession, filed_on, available_at)
    select s.id, x.concept, x.start, x."end", x.value, x.unit, x.form, x.accession, x.filed, ${now} from jsonb_to_recordset(${sql.json(rows as never)}) as x(cik text, concept text, start date, "end" date, value numeric, unit text, form text, accession text, filed date)
    join desk.issuers s on s.cik = x.cik on conflict do nothing`;
  if (b.facts?.length)
    await sql`insert into desk.financial_facts (issuer_id, concept, period_start, period_end, value, unit, form, accession, filed_on, available_at)
    select issuer_id, 'revenue_ttm', period_start, period_end, value, unit, form, accession, filed_on, ${now} from desk.financial_facts where concept = 'revenue' and unit = 'USD' and form = '10-K' and period_end - period_start between 350 and 380 on conflict do nothing`;
  const events: number[] = [];
  for (const [source, docs] of Object.entries(b.documents ?? {})) {
    const ciks = [...new Set(docs.flatMap((d) => d.issuerIds ?? []).flatMap((i) => (i.startsWith("cik:") ? [i.slice(4)] : [])))];
    const byCik = ciks.length
      ? new Map(
          (await sql<{ cik: string; id: string }[]>`select cik, id from desk.issuers where cik = any(${ciks}::text[])`).map((r) => [`cik:${r.cik}`, r.id]),
        )
      : null;
    const ready = byCik ? docs.map((d) => ({ ...d, issuerIds: d.issuerIds?.flatMap((i) => byCik.get(i) ?? (i.startsWith("cik:") ? [] : [i])) })) : docs;
    events.push(...(await ingestDocuments(sql, source, ready, now)).events);
  }
  return [...new Set(events)];
}
const WHEN = { before: ", before the market opens", after: ", after the market closes" };
/** Replaces the provider's coming dates with its newest list. A date from the company itself, or from the owner, takes the place of the provider's. */
async function applyEarnings(sql: Db, rows: NonNullable<Batch["earnings"]>, now: Date) {
  const today = etDate(now),
    data = rows
      .filter((r) => r.date >= today)
      .map((r) => ({
        symbol: r.symbol,
        date: r.date,
        title: `Earnings report${r.when ? WHEN[r.when] : ""}`,
        at: r.when === "before" ? etInstant(r.date, 9, 30) : null,
      }));
  await sql`with coming as (select distinct on (i.issuer_id, x.date) i.issuer_id, x.date, x.title, x.at
      from jsonb_to_recordset(${sql.json(data as never)}) as x(symbol text, date date, title text, at timestamptz) join desk.instruments i on i.symbol = x.symbol and i.valid_to is null
      where not exists (select 1 from desk.calendar_events o where o.issuer_id = i.issuer_id and o.added_by <> 'finnhub' and o.binary_risk and o.cancelled_at is null
        and (o.kind = 'earnings' or o.title ~* 'earnings|results') and abs(o.on_date - x.date) <= 14) order by i.issuer_id, x.date, x.at nulls last, x.title),
    gone as (update desk.calendar_events c set cancelled_at = ${now}, cancelled_by = 'provider' where c.added_by = 'finnhub' and c.cancelled_at is null and c.on_date >= ${today}
      and not exists (select 1 from coming x where x.issuer_id = c.issuer_id and x.date = c.on_date and x.title = c.title))
    insert into desk.calendar_events (issuer_id, kind, title, on_date, at, projected, binary_risk, source_url, added_by, available_at)
      select issuer_id, 'earnings', title, date, at, true, true, 'https://finnhub.io/docs/api/earnings-calendar', 'finnhub', ${now} from coming
      on conflict (issuer_id, kind, on_date, title) do update set cancelled_at = null, cancelled_by = null, available_at = excluded.available_at where calendar_events.cancelled_by = 'provider'`;
}
/** What the company that filed the report is to the company it names. */
const TURNED = { customer: "supplier", supplier: "customer", competitor: "competitor" } as const;
/**
 * News about a named customer or supplier can reach the company that depends on it, so each link runs from the named company to the filer.
 * The filer's own report is an original source, so those two count as verified. A competitor is only a lead. The owner's review is never overwritten.
 */
async function applyLinks(sql: Db, rows: NonNullable<Batch["links"]>, now: Date) {
  const data = rows.map((r) => ({
    cik: r.cik,
    named: r.issuerId,
    kind: TURNED[r.kind],
    effect: r.kind === "competitor" ? "unclear" : "same",
    status: r.kind === "competitor" ? "lead" : "verified",
    url: r.url,
    filed: r.filed,
    mechanism: `names ${r.name} as a ${r.kind}: "${r.sentence.length > 320 ? around(r.sentence, r.name) : r.sentence}"`,
  }));
  await sql`insert into desk.relationships (from_issuer, to_issuer, kind, mechanism, effect, source_url, stated_on, status, available_at)
    select distinct on (x.named, s.id, x.kind) x.named, s.id, x.kind, s.name || ' ' || x.mechanism, x.effect, x.url, x.filed, x.status, ${now}
    from jsonb_to_recordset(${sql.json(data as never)}) as x(cik text, named text, kind text, effect text, status text, url text, filed date, mechanism text)
    join desk.issuers s on s.cik = x.cik join desk.issuers n on n.id = x.named where s.id <> x.named order by x.named, s.id, x.kind
    on conflict (from_issuer, to_issuer, kind) do update set mechanism = excluded.mechanism, source_url = excluded.source_url, stated_on = excluded.stated_on
      where relationships.reviewed_at is null and relationships.stated_on < excluded.stated_on`;
}
/** A long list of names is cut to the part around the one that matters. */
function around(sentence: string, name: string) {
  const at = sentence.indexOf(name),
    from = Math.max(0, at - 160),
    to = Math.min(sentence.length, at + name.length + 120);
  return `${from ? "…" : ""}${sentence.slice(from ? sentence.indexOf(" ", from) + 1 : 0, to < sentence.length ? sentence.lastIndexOf(" ", to) : to)}${to < sentence.length ? "…" : ""}`;
}
/** Names that never said "common stock" end in all sorts of words about the shares. None of them belong in a company's name. */
export const plainName = (n: string) =>
  n
    .replace(/^D\/B\/A\s+/, "")
    .replace(/[\s,]+((Spon\w+|Unsponsored) )?(American Deposit[ao]ry|ADRs?\b|ADS\b|(New York|NY) Registry|\(each represent).*$/i, "")
    .replace(/^(.{6,}) \1$/, "$1")
    .replace(/[\s,]+(Class [A-C] )?((Common\s+St|Common$|Common New|Common \(|Cmn )|(Limited |Subordinate )?Voting Shares|Shares\b|Representing ).*$/i, "")
    .replace(/\s+(\(?REIT\)?|New|\(DE\))$/, "")
    .trim() || n;
/** An empty shell calls its shares common stock too. Its name gives it away even before the SEC's industry code does. */
const SHELL = "\\m(acquisitions?|spac|blank check)\\M";
/**
 * Gives listings the exchange file leaves unexplained the type a second source states. The owner's own review always wins.
 * Shares that may be screened also need an operating company behind it: no shell, and an industry on file with the SEC, which investment companies lack.
 */
async function settleTypes(tx: Tx, now: Date) {
  await tx`update desk.instruments i set security_type = t.type from (
      select j.id, case when j.stated_type in ('common','adr') and (s.kind <> 'operating' or s.name ~* ${SHELL} or coalesce(s.industry, '') not like 'SIC %') then 'unknown' else j.stated_type end type
      from desk.instruments j join desk.issuers s on s.id = j.issuer_id
      where j.valid_to is null and j.stated_type is not null and not exists (select 1 from desk.type_exceptions e where e.instrument_id = j.id)) t
    where i.id = t.id and i.security_type <> t.type`;
  // News is matched by name. The exchange file only supplies one for listings it calls common stock.
  const nameless = await tx<
    { issuer: string; name: string; foreign: boolean }[]
  >`select s.id issuer, s.name, bool_and(i.security_type = 'adr') "foreign" from desk.instruments i join desk.issuers s on s.id = i.issuer_id
    where i.valid_to is null and (i.security_type = 'adr' or (i.stated_type = 'common' and i.security_type = 'common')) and not exists (select 1 from desk.aliases a where a.issuer_id = s.id and a.kind = 'name' and a.valid_to is null) group by s.id`;
  for (const n of nameless) {
    const name = plainName(n.name),
      key = nameKey(name);
    if (n.foreign && name !== n.name) await tx`update desk.issuers set name = ${name} where id = ${n.issuer}`;
    if (key.length >= 3)
      await tx`insert into desk.aliases (issuer_id, kind, value, norm, source, valid_from) values (${n.issuer}, 'name', ${name}, ${key}, 'directory', ${now}) on conflict do nothing`;
  }
  const also = Object.entries(KNOWN_AS).flatMap(([symbol, names]) => names.map((name) => ({ symbol, name, key: norm(name) })));
  await tx`insert into desk.aliases (issuer_id, kind, value, norm, source, valid_from) select i.issuer_id, 'name', x.name, x.key, 'directory', ${now} from jsonb_to_recordset(${tx.json(also)}) as x(symbol text, name text, key text)
    join desk.instruments i on i.symbol = x.symbol and i.valid_to is null and i.security_type in ('common','adr')
    where not exists (select 1 from desk.aliases a where a.issuer_id = i.issuer_id and a.kind = 'name' and a.norm = x.key and a.valid_to is null) on conflict do nothing`;
}
async function applyTypes(sql: Db, types: NonNullable<Batch["types"]>, now: Date) {
  await sql.begin(async (tx) => {
    // Whatever is no longer stated is unresolved again.
    await tx`update desk.instruments i set stated_type = x.type, security_type = case when x.type is null and not exists (select 1 from desk.type_exceptions e where e.instrument_id = i.id) then 'unknown' else i.security_type end
      from jsonb_to_recordset(${tx.json(types as never)}) as x(symbol text, type text)
      where i.symbol = x.symbol and i.valid_to is null and (i.security_type = 'unknown' or i.stated_type is not null) and i.stated_type is distinct from x.type`;
    await settleTypes(tx, now);
  });
}
async function applyDirectory(sql: Db, rows: NonNullable<Batch["directory"]>, now: Date) {
  const day = etDate(now).replaceAll("-", ""),
    clean = (n: string) =>
      n
        .replace(/\s+-\s+.*$/, "")
        .replace(/\b(Class [A-C] )?(Common Stock|Common Shares?|Ordinary Shares?).*$/i, "")
        .trim() || n;
  const data = rows.map((r) => ({
    ...r,
    issuerName: clean(r.name),
    key: nameKey(clean(r.name)),
    id: `ins:${r.symbol}:${day}`,
    issuer: `iss:${r.symbol}:${day}`,
    symKey: norm(r.symbol),
    sectorOf: Object.entries(SECTOR_ETF).find(([, e]) => e === r.symbol)?.[0] ?? null,
  }));
  await sql.begin(async (tx) => {
    for (const part of chunk(data)) {
      const j = tx`jsonb_to_recordset(${tx.json(part as never)}) as x(symbol text, exchange text, "securityType" text, bankrupt boolean, "issuerName" text, key text, id text, issuer text, "symKey" text, "sectorOf" text)`;
      await tx`insert into desk.issuers (id, name, kind, status, first_seen_at) select x.issuer, x."issuerName", case when x."securityType" = 'fund' then 'fund' else 'operating' end, case when x.bankrupt then 'bankrupt' else 'active' end, ${now} from ${j}
        where not exists (select 1 from desk.instruments i where i.symbol = x.symbol and i.valid_to is null) on conflict do nothing`;
      await tx`insert into desk.instruments (id, issuer_id, symbol, exchange, security_type, tradable, is_benchmark, benchmark_sector, valid_from) select x.id, x.issuer, x.symbol, x.exchange, x."securityType", true, x.symbol = 'SPY' or x."sectorOf" is not null, x."sectorOf", ${now} from ${j}
        where not exists (select 1 from desk.instruments i where i.symbol = x.symbol and i.valid_to is null) on conflict do nothing`;
      await tx`update desk.instruments i set security_type = coalesce((select e.security_type from desk.type_exceptions e where e.instrument_id = i.id), x."securityType"), stated_type = case when x."securityType" = 'unknown' then i.stated_type end, exchange = x.exchange from ${j} where i.symbol = x.symbol and i.valid_to is null`;
      await tx`update desk.issuers s set status = case when x.bankrupt then 'bankrupt' else 'active' end from ${j}, desk.instruments i where i.symbol = x.symbol and i.valid_to is null and s.id = i.issuer_id`;
      await tx`insert into desk.aliases (issuer_id, kind, value, norm, source, valid_from) select i.issuer_id, 'symbol', x.symbol, x."symKey", 'directory', ${now} from ${j}, desk.instruments i where i.symbol = x.symbol and i.valid_to is null on conflict do nothing`;
      await tx`insert into desk.aliases (issuer_id, kind, value, norm, source, valid_from) select i.issuer_id, 'name', x."issuerName", x.key, 'directory', ${now} from ${j}, desk.instruments i where i.symbol = x.symbol and i.valid_to is null and x."securityType" = 'common' and length(x.key) >= 3 on conflict do nothing`;
    }
    await settleTypes(tx, now);
    // Only a full directory may retire symbols. Retired ones stay for past experiments.
    if (rows.length > 3000) {
      await tx`update desk.instruments set active = false, valid_to = ${now} where valid_to is null and not (symbol = any(${rows.map((r) => r.symbol)}))`;
      await tx`update desk.aliases a set valid_to = ${now} where kind = 'symbol' and valid_to is null and not (value = any(${rows.map((r) => r.symbol)}))`;
    }
  });
}
async function applyBars(sql: Db, bars: BarRow[], ids: Map<string, string>, now: Date) {
  const good = bars.filter((b) => ids.has(b.symbol) && b.low > 0 && b.high >= Math.max(b.open, b.close) && b.low <= Math.min(b.open, b.close));
  const daily = good
    .filter((b) => b.timeframe === "day")
    .map((b) => ({
      instrument_id: ids.get(b.symbol)!,
      session_date: etDate(b.start),
      feed: b.feed,
      adjustment: b.adjustment,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
      available_at: now,
    }));
  // The first stored value stands: a later restatement must not change what an earlier decision saw.
  for (const rows of chunk(daily)) await sql`insert into desk.daily_bars ${sql(rows)} on conflict do nothing`;
  const fifteen = good.filter((b) => b.timeframe === "15min");
  if (!fifteen.length) return;
  const sessions = new Map(
    (await sql<{ d: string; open_at: Date; close_at: Date }[]>`select session_date::text d, open_at, close_at from desk.sessions`).map((s) => [s.d, s]),
  );
  const groups = Map.groupBy(fifteen, (b) => `${b.symbol}|${b.feed}|${etDate(b.start)}`),
    out: Record<string, unknown>[] = [],
    want: { id: string; feed: string; day: string; elapsed: number }[] = [];
  // Only a series that starts late or skips an interval needs a stored total to continue from.
  for (const [k, xs] of groups) {
    const [symbol, feed, day] = k.split("|") as [string, string, string],
      s = sessions.get(day);
    if (!s) continue;
    let expected = 15;
    for (const b of xs.sort((a, z) => +a.start - +z.start)) {
      const end = new Date(+b.start + 900_000);
      if (b.start < s.open_at || end > s.close_at || end > now) continue;
      const elapsed = minutes(s.open_at, end);
      if (elapsed !== expected) want.push({ id: ids.get(symbol)!, feed, day, elapsed: elapsed - 15 });
      expected = elapsed + 15;
    }
  }
  const stored = new Map(
    want.length
      ? (
          await sql<
            { k: string; cum: string }[]
          >`select b.instrument_id || '|' || b.feed || '|' || b.session_date || '|' || b.elapsed_min k, b.cum_volume cum from desk.intraday_bars b
          join unnest(${want.map((w) => w.id)}::text[], ${want.map((w) => w.feed)}::text[], ${want.map((w) => w.day)}::text[], ${want.map((w) => w.elapsed)}::int[]) w(id, feed, day, elapsed)
            on b.instrument_id = w.id and b.feed = w.feed and b.session_date = w.day::date and b.elapsed_min = w.elapsed where b.bar_minutes = 15`
        ).map((r) => [r.k, Number(r.cum)])
      : [],
  );
  for (const [k, xs] of groups) {
    const [symbol, feed, day] = k.split("|") as [string, string, string],
      s = sessions.get(day);
    if (!s) continue;
    const id = ids.get(symbol)!;
    let cum = 0,
      expected = 15;
    for (const b of xs.sort((a, z) => +a.start - +z.start)) {
      const end = new Date(+b.start + 900_000);
      if (b.start < s.open_at || end > s.close_at || end > now) continue;
      const elapsed = minutes(s.open_at, end);
      if (elapsed !== expected) {
        // Continue from what is stored. A missing interval makes the running total unknowable, so stop there.
        const before = stored.get(`${id}|${feed}|${day}|${elapsed - 15}`);
        if (before === undefined) break;
        cum = before;
      }
      cum += b.volume;
      expected = elapsed + 15;
      out.push({
        instrument_id: id,
        session_date: day,
        elapsed_min: elapsed,
        bar_minutes: 15,
        feed,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
        cum_volume: cum,
        end_at: end,
        available_at: now,
      });
    }
  }
  for (const rows of chunk(out)) await sql`insert into desk.intraday_bars ${sql(rows as never)} on conflict do nothing`;
}
