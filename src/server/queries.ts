import { industryMatch } from "@/domain/themes";
import "server-only";
import { etDate, marketState } from "@/domain/time";
import { preferred } from "@/domain/measures";
import { SECTOR_ETF } from "@/engine/apply";
import type { Filter } from "@/domain/search";
import { loadSessions, loadSplits, onNewBasis } from "@/engine/market";
import { guess, outlook } from "@/domain/outlook";
import { cached, ready, recordTransfer, type Db } from "./db";
import { brief, stored } from "@/runner/analyst";
import { env } from "./env";
export async function appNow(sql: Db): Promise<Date> {
  if (env().APP_MODE !== "demo") return new Date();
  const [c] = await sql<{ now_at: Date }[]>`select now_at from desk.sim_clock where id = 1`;
  return c?.now_at ?? new Date();
}
export async function shell() {
  const sql = await ready(),
    now = await appNow(sql),
    sessions = await loadSessions(sql, now),
    st = marketState(now, sessions);
  const [x] = await sql<
    { unread: number; urgent: number; failing: number; total: number; ok: number; playing: boolean | null; beat: { at: string } | null }[]
  >`select (select count(*)::int from desk.alerts where acked_at is null) unread, (select count(*)::int from desk.alerts where acked_at is null and severity = 'urgent') urgent,
    (select count(*)::int from desk.connectors where failures > 0) failing, (select count(*)::int from desk.connectors) total, (select count(*)::int from desk.connectors where last_success is not null) ok, (select playing from desk.sim_clock) playing, (select value from desk.settings where key = 'heartbeat') beat`;
  return {
    mode: env().APP_MODE,
    now,
    phase: st.phase,
    session: st.session,
    next: st.next,
    collecting: env().ENABLE_COLLECTION,
    ...x!,
    beatAge: x!.beat ? (+now - Date.parse(x!.beat.at)) / 1000 : null,
  };
}
export interface Stock {
  symbol: string;
  name: string;
  foreign: boolean;
  /** Newest first, with stories that have run out last. */
  events: string[];
  /** What the app says about the first of them, and how solid its news is. */
  state: string | null;
  stage: string | null;
}
/** Every stock with a story that was looked into. Entries replaced by a corrected one are left out. */
export async function stocks(): Promise<Stock[]> {
  const sql = await ready(),
    now = await appNow(sql);
  const list = cached<Omit<Stock, "state" | "stage">[]>(
    sql,
    "stocks",
    () => sql`select i.symbol, s.name, i.security_type = 'adr' "foreign", array_agg(e.id::text order by e.stage = 'expired', e.last_material_at desc, e.id desc) events
      from desk.events e join lateral (select instrument_id from desk.decisions where event_id = e.id and decided_at <= ${now} order by decided_at desc, id desc limit 1) d on true
      join desk.instruments i on i.id = d.instrument_id join desk.issuers s on s.id = e.issuer_id
      where e.first_detected_at <= ${now} and e.stage <> 'superseded' group by i.id, i.symbol, s.name order by i.symbol, i.id`,
  );
  // Read apart from the names, because these change through the day and the names do not.
  const standing = cached<{ id: string; state: string; stage: string }[]>(
    sql,
    "stock-states",
    () => sql`select distinct on (d.instrument_id) e.id::text, d.state, e.stage
      from desk.events e join lateral (select instrument_id, state from desk.decisions where event_id = e.id and decided_at <= ${now} order by decided_at desc, id desc limit 1) d on true
      where e.first_detected_at <= ${now} and e.stage <> 'superseded' order by d.instrument_id, e.stage = 'expired', e.last_material_at desc, e.id desc`,
  );
  const by = new Map((await standing).map((x) => [x.id, x]));
  return (await list).map((s) => ({ ...s, state: by.get(s.events[0]!)?.state ?? null, stage: by.get(s.events[0]!)?.stage ?? null }));
}
const CARD = (
  sql: Db,
  now: Date,
) => sql`select d.id, d.event_id, d.instrument_id, d.decided_at, d.state, d.catalyst_score::float cs, d.catalyst_coverage::float cc, d.opportunity_score::float os, d.opportunity_coverage::float oc, d.components, d.features, d.inputs, d.blockers, d.plan, d.config_id, d.formula_version,
  e.title, e.family, e.stage, e.direction, e.relation, e.first_public_at, e.public_time_verified, e.first_detected_at, e.last_material_at, e.recheck_at, e.milestone_at, e.counterparty, i.symbol, i.exchange, s.name issuer, s.id issuer_id, s.sector, i.security_type = 'adr' "foreign",
  q.bid::float, q.ask::float, q.last::float, q.at quote_at, q.feed quote_feed, (select array_agg(distinct o.tier) from desk.claims c join desk.documents x on x.id = c.document_id join desk.sources o on o.id = x.source_id where c.event_id = e.id) tiers, exists (select 1 from desk.watchlist w where w.instrument_id = i.id and w.pinned) pinned
  from desk.events e join lateral (select * from desk.decisions where event_id = e.id and decided_at <= ${now} order by decided_at desc, id desc limit 1) d on true join desk.instruments i on i.id = d.instrument_id join desk.issuers s on s.id = e.issuer_id left join lateral (select * from desk.quotes where instrument_id = i.id and at <= ${now} order by at desc limit 1) q on true`;
export interface Card {
  id: string;
  event_id: string;
  instrument_id: string;
  decided_at: Date;
  state: string;
  cs: number;
  cc: number;
  os: number;
  oc: number;
  components: { catalyst: Comp[]; opportunity: Comp[] };
  features: Record<string, any>;
  inputs: {
    baseline: { price: number; label: string; at: string } | null;
    documents: string[];
    claims: string[];
    quoteAt: string | null;
    volumeCutoff: string | null;
    barsThrough: string | null;
  };
  blockers: { code: string; kind: string; text: string }[];
  plan: any;
  config_id: string;
  formula_version: string;
  title: string;
  family: string;
  stage: string;
  direction: string;
  relation: string;
  first_public_at: Date | null;
  public_time_verified: boolean;
  first_detected_at: Date;
  last_material_at: Date;
  recheck_at: Date | null;
  milestone_at: Date | null;
  counterparty: string | null;
  symbol: string;
  exchange: string;
  issuer: string;
  /** The US certificate of a foreign company's shares, such as TSMC's. */
  foreign: boolean;
  issuer_id: string;
  sector: string | null;
  bid: number | null;
  ask: number | null;
  last: number | null;
  quote_at: Date | null;
  quote_feed: string | null;
  tiers: string[] | null;
  pinned: boolean;
}
interface Comp {
  key: string;
  label: string;
  weight: number;
  credit: number | null;
  rule: string;
  tone: string;
}
export async function cards(sql: Db, now: Date): Promise<Card[]> {
  return sql<
    Card[]
  >`with c as (${CARD(sql, now)} where e.first_detected_at <= ${now} and e.last_material_at > ${new Date(+now - 5 * 86_400_000)} and e.stage not in ('superseded','expired'))
    select * from c order by case state when 'paper_candidate' then 0 when 'watching' then 1 when 'extended' then 2 when 'data_unavailable' then 3 else 4 end, least(cs, os) desc, least(cc, oc) desc, (features->>'extension')::float nulls last, last_material_at desc, event_id limit 60`;
}
export async function card(sql: Db, now: Date, eventId: string): Promise<Card | null> {
  return (await sql<Card[]>`${CARD(sql, now)} where e.id = ${eventId} and e.first_detected_at <= ${now}`)[0] ?? null;
}
export async function position(sql: Db) {
  const [p] =
    await sql`select p.*, p.entry_price::float entry, p.realized::float pnl, i.symbol, s.name issuer, e.title event_title, e.stage, (select row_to_json(o) from desk.orders o where o.position_id = p.id order by o.id desc limit 1) order_row from desk.positions p join desk.instruments i on i.id = p.instrument_id join desk.issuers s on s.id = i.issuer_id left join desk.events e on e.id = p.event_id where p.account_id = 'owner' and p.status in ('pending','open','exit_pending')`;
  return p ?? null;
}
export async function quote(sql: Db, instrumentId: string, now: Date) {
  return (
    (
      await sql<
        { bid: number | null; ask: number | null; at: Date; feed: string }[]
      >`select bid::float, ask::float, at, feed from desk.quotes where instrument_id = ${instrumentId} and at <= ${now} order by at desc limit 1`
    )[0] ?? null
  );
}
export async function chart(sql: Db, instrumentId: string, now: Date, around: Date) {
  const from = etDate(new Date(+around - 4 * 86_400_000)),
    bars = await sql<
      { t: Date; c: number }[]
    >`select end_at t, close::float c from desk.intraday_bars where instrument_id = ${instrumentId} and session_date >= ${from} and end_at <= ${now} and available_at <= ${now} order by end_at desc limit 180`;
  return bars.reverse().map((b) => ({ t: +b.t, c: b.c }));
}
/** Percent change of the stock, SPY and its sector from one shared moment: the last bar ending at or before the release. */
export async function response(sql: Db, c: Pick<Card, "instrument_id" | "symbol" | "sector">, now: Date, since: Date) {
  const names: [string, string][] = [
      [c.symbol, c.symbol],
      ["SPY", "SPY"],
      ...(c.sector && SECTOR_ETF[c.sector] ? [[SECTOR_ETF[c.sector]!, `${c.sector} (${SECTOR_ETF[c.sector]})`] as [string, string]] : []),
    ],
    rows = await sql<
      { symbol: string; t: Date; c: number }[]
    >`select i.symbol, b.end_at t, b.close::float c from desk.intraday_bars b join desk.instruments i on i.id = b.instrument_id
      where (b.instrument_id = ${c.instrument_id} or (i.is_benchmark and i.symbol = any(${names.slice(1).map((n) => n[0])}))) and b.session_date between ${etDate(new Date(+since - 5 * 86_400_000))} and ${etDate(new Date(+since + 14 * 86_400_000))} and b.end_at <= ${now} and b.available_at <= ${now} order by b.end_at`;
  const made = names.map(([symbol, label]) => {
    const own = rows.filter((r) => r.symbol === symbol),
      base = own.filter((r) => r.t <= since).at(-1);
    return { key: symbol, label, points: base ? [base, ...own.filter((r) => r.t > since)].map((r) => ({ t: +r.t, v: r.c / base.c - 1 })) : [] };
  });
  // Without a price for the stock itself there is nothing to compare.
  return made[0]!.points.length > 1 ? made.filter((m) => m.points.length > 1) : [];
}
/** Daily prices for the past month, then the range and a drawn guess for the next five sessions. Nothing is shown when the latest close is missing or a split is unresolved. */
export async function ahead(sql: Db, instrumentId: string, now: Date) {
  const sessions = await loadSessions(sql, now),
    last = sessions.filter((s) => s.closeAt <= now).at(-1)?.date,
    next = sessions.filter((s) => last && s.date > last).map((s) => s.date);
  if (!last) return null;
  const from = etDate(new Date(+now - 170 * 86_400_000)),
    [r] = await sql<{ bars: [string, number, number, number, number, number][] }[]>`
      select jsonb_agg(jsonb_build_array(session_date, open, high, low, close, volume) order by session_date) bars from desk.daily_bars
      where instrument_id = ${instrumentId} and session_date between ${from} and ${last} and available_at <= ${now} and not imported and adjustment = 'split' group by feed order by max(session_date) desc, feed limit 1`,
    [open] =
      await sql`select 1 from desk.corporate_actions where instrument_id = ${instrumentId} and not resolved and available_at <= ${now} and ex_date between ${from} and ${etDate(now)} limit 1`;
  if (!r || open) return null;
  const raw = r.bars.map(([date, o, high, low, close, volume]) => ({ date, open: o, high, low, close, volume })),
    bars = (await onNewBasis(sql, now, from, await loadSplits(sql, now), new Map([[instrumentId, raw]]))).get(instrumentId)!,
    month = new Date(`${last}T00:00:00Z`);
  if (bars.at(-1)?.date !== last) return null;
  month.setUTCDate(month.getUTCDate() - 31);
  const past = bars.filter((b) => b.date > month.toISOString().slice(0, 10));
  return past.length < 2 ? null : { o: outlook(bars, next), g: guess(bars, next), past, before: bars.at(-2)!.close };
}
export async function fit(sql: Db, issuerId: string, instrumentId: string, now: Date) {
  const [r] = await sql<
    { cap: number | null; as_of: string | null; range: number | null }[]
  >`select s.market_cap::float cap, s.market_cap_as_of::text as_of, (select range_fraction::float from desk.eligibility where instrument_id = ${instrumentId} and as_of <= ${etDate(now)} order by as_of desc limit 1) range from desk.issuers s where s.id = ${issuerId}`;
  return {
    ...preferred({ marketCap: r?.cap ?? null, capAsOf: r?.as_of ?? null, range: r?.range ?? null }, etDate(now)),
    asOf: r?.as_of ?? null,
    range: r?.range ?? null,
  };
}
export async function search(sql: Db, now: Date, f: Filter): Promise<(Card & { passage: string | null; source: string | null; url: string | null })[]> {
  const w = [sql`e.first_detected_at <= ${now}`],
    any = (c: ReturnType<typeof sql>, v?: string[]) => {
      if (v?.length) w.push(sql`and ${c} = any(${v})`);
    };
  any(sql`e.stage`, f.stage);
  any(sql`e.family`, f.family);
  any(sql`e.relation`, f.relation);
  any(sql`d.state`, f.state);
  if (f.sector?.length) {
    const m = industryMatch(f.sector);
    w.push(sql`and (s.sector = any(${m.sectors}) or s.industry = any(${m.codes}) or i.symbol = any(${m.symbols}))`);
  }
  if (f.since) w.push(sql`and (e.last_material_at at time zone 'America/New_York')::date >= ${f.since}`);
  if (f.until) w.push(sql`and (e.last_material_at at time zone 'America/New_York')::date <= ${f.until}`);
  if (f.maxMove !== undefined)
    w.push(sql`and (d.inputs->'baseline'->>'price') is not null and abs(q.ask / nullif((d.inputs->'baseline'->>'price')::numeric, 0) - 1) <= ${f.maxMove}`);
  if (f.minRoom !== undefined) w.push(sql`and (d.plan->>'target')::numeric / nullif(q.ask, 0) - 1 >= ${f.minRoom}`);
  if (f.tier?.length)
    w.push(
      sql`and exists (select 1 from desk.claims c join desk.documents x on x.id = c.document_id join desk.sources o on o.id = x.source_id where c.event_id = e.id and o.tier = any(${f.tier}))`,
    );
  const t = f.text?.trim(),
    sym = t?.replace(/^\$/, "").toUpperCase() ?? "",
    like = `%${(t ?? "").toLowerCase().replace(/[%_\\]/g, "\\$&")}%`;
  if (t)
    w.push(
      sql`and (i.symbol = ${sym} or exists (select 1 from desk.aliases a where a.issuer_id = s.id and a.norm like ${like}) or exists (select 1 from desk.claims c join desk.documents x on x.id = c.document_id where c.event_id = e.id and x.available_at <= ${now} and x.tsv @@ websearch_to_tsquery('english', ${t})))`,
    );
  const where = w.reduce((a, b) => sql`${a} ${b}`);
  return sql`with c as (${CARD(sql, now)} where ${where} order by e.last_material_at desc limit 60) select c.*, m.passage, m.source, m.url from c left join lateral (select ts_headline('english', x.title || '. ' || x.excerpt, websearch_to_tsquery('english', ${t ?? ""}), 'StartSel=⟦, StopSel=⟧, MaxWords=32, MinWords=16') passage, o.name source, x.url from desk.claims k join desk.documents x on x.id = k.document_id join desk.sources o on o.id = x.source_id where k.event_id = c.event_id and x.available_at <= ${now} order by ts_rank(x.tsv, websearch_to_tsquery('english', ${t ?? ""})) desc, x.id limit 1) m on true order by c.last_material_at desc` as unknown as Promise<any>;
}
export async function eventDetail(sql: Db, now: Date, c: Card, model: string | null) {
  const [evidence, transitions, history, calendar, facts, notes, related, attention, discussion, b] = await Promise.all([
    sql`select x.id::text, x.title, x.excerpt, x.url, x.published_at, x.published_date::text, x.published_precision, x.first_observed_at, x.revision, x.deleted_at, x.form_type, o.name source, o.tier, v.stance, v.independence, k.stage, k.facts, v.origin_group_id origin from desk.claims k join desk.evidence v on v.claim_id = k.id join desk.documents x on x.id = v.document_id join desk.sources o on o.id = x.source_id where k.event_id = ${c.event_id} and v.available_at <= ${now} and not exists (select 1 from desk.document_issuers m where m.document_id = x.id and m.issuer_id = ${c.issuer_id} and m.status = 'rejected') order by x.first_observed_at desc, x.id desc limit 80`,
    sql`select from_stage, to_stage, cause, at from desk.event_transitions where event_id = ${c.event_id} and at <= ${now} order by id desc`,
    sql`select id, decided_at, state, catalyst_score::float cs, opportunity_score::float os, blockers->0->>'text' why, config_id from desk.decisions where event_id = ${c.event_id} and decided_at <= ${now} order by id desc limit 25`,
    sql`select title, on_date::text, projected, binary_risk, source_url from desk.calendar_events where issuer_id = ${c.issuer_id} and cancelled_at is null and available_at <= ${now} and on_date between ${etDate(now)} and ${etDate(new Date(+now + 30 * 86_400_000))} order by on_date`,
    sql`select distinct on (concept, period_end) concept, value::float, unit, period_start::text, period_end::text, form, filed_on::text from desk.financial_facts where issuer_id = ${c.issuer_id} and concept <> 'revenue_ttm' and available_at <= ${now} order by concept, period_end desc, filed_on desc limit 24`,
    sql`select kind, body, url, at from desk.annotations where event_id = ${c.event_id} order by id desc`,
    sql`select r.id, r.kind, r.mechanism, r.status, r.source_url, r.stated_on::text, r.reviewed_at, s.name, i.symbol, (select max(e.id)::text from desk.events e where e.issuer_id = s.id and e.stage not in ('superseded','expired') and e.relation = 'direct') story, r.from_issuer = ${c.issuer_id} outward from desk.relationships r join desk.issuers s on s.id = case when r.from_issuer = ${c.issuer_id} then r.to_issuer else r.from_issuer end left join desk.instruments i on i.issuer_id = s.id and i.valid_to is null and i.security_type in ('common','adr') where ${c.issuer_id} in (r.from_issuer, r.to_issuer) and r.status <> 'rejected' and r.available_at <= ${now} order by r.reviewed_at is null, r.status = 'verified' desc, r.stated_on desc nulls last, r.id limit 40`,
    // The newest reading from each service, so a frequent one cannot push the others out.
    sql`select * from (select distinct on (a.source_id) o.name source, a.at, a.mentions, a.prior_mentions, a.detail->'extracts' extracts, a.detail->'usual' usual, a.detail->>'tone' tone, a.detail->'shares' shares from desk.attention a join desk.sources o on o.id = a.source_id where a.issuer_id = ${c.issuer_id} and a.mentions is not null and a.source_id <> 'sentisense:movers' and a.at <= ${now} and a.at > ${new Date(+now - 14 * 86_400_000)} order by a.source_id, a.at desc) x order by at desc, source`,
    sql`select x.excerpt, x.title, x.url, x.published_at from desk.documents x join desk.document_issuers m on m.document_id = x.id and m.issuer_id = ${c.issuer_id} and m.status = 'linked' where x.meta ? 'discussion' and x.deleted_at is null and x.available_at <= ${now} and x.available_at > ${new Date(+now - 7 * 86_400_000)} order by x.available_at desc, x.id desc limit 6`,
    model ? brief(sql, String(c.event_id), now) : null,
  ]);
  // Wording about older evidence is never shown.
  const written = b && model ? await stored(sql, b, model) : null,
    standing = new Map(b?.docs.map((x) => [x.id, x]));
  return { written, standing, evidence, transitions, history, calendar, facts, notes, related, attention, discussion };
}

/** Stage and decision as they stood at `at`, from append-only history rather than the current event row. */
export async function replay(sql: Db, at: Date) {
  const rows = await sql<
    {
      event_id: string;
      symbol: string;
      title: string;
      state: string;
      stage: string;
      cs: number;
      os: number;
      ask: number | null;
      baseline: number | null;
      decided_at: Date;
      why: string | null;
    }[]
  >`
    select * from (select distinct on (d.event_id) d.event_id, i.symbol, e.title, d.state, coalesce((select t.to_stage from desk.event_transitions t where t.event_id = d.event_id and t.at <= ${at} order by t.id desc limit 1), 'unverified') stage, d.catalyst_score::float cs, d.opportunity_score::float os, (d.features->>'ask')::float ask, (d.inputs->'baseline'->>'price')::float baseline, d.decided_at, d.blockers->0->>'text' why
      from desk.decisions d join desk.events e on e.id = d.event_id join desk.instruments i on i.id = d.instrument_id where d.decided_at <= ${at} and d.decided_at > ${new Date(+at - 5 * 86_400_000)} order by d.event_id, d.decided_at desc, d.id desc) x
    where stage not in ('superseded','expired') order by case state when 'paper_candidate' then 0 when 'watching' then 1 when 'extended' then 2 when 'data_unavailable' then 3 else 4 end, least(cs, os) desc, event_id limit 40`;
  const [n] = await sql<
    { previous: Date | null; next: Date | null }[]
  >`select (select max(decided_at) from desk.decisions where decided_at < ${at}) previous, (select min(decided_at) from desk.decisions where decided_at > ${at}) next`;
  return { rows, previous: n!.previous, next: n!.next };
}
/** The visit before this one. A new visit starts after 30 quiet minutes. */
export async function lastVisit(sql: Db): Promise<Date | null> {
  const [v] = await sql<{ value: { previous?: string } }[]>`select value from desk.settings where key = 'visits'`;
  return v?.value.previous ? new Date(v.value.previous) : null;
}
export async function recordVisit(sql: Db, now: Date) {
  if (env().APP_MODE !== "demo") await recordTransfer(sql, now).catch(() => {});
  const [v] = await sql<{ value: { previous?: string; current: string } }[]>`select value from desk.settings where key = 'visits'`,
    gap = v ? +now - Date.parse(v.value.current) : Infinity;
  if (gap >= 0 && gap < 60_000) return;
  const value = { current: now.toISOString(), previous: gap > 30 * 60_000 || gap < 0 ? v?.value.current : v?.value.previous };
  await sql`insert into desk.settings values ('visits', ${sql.json(value as never)}, ${now}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
}
