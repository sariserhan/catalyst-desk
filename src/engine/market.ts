import type postgres from "postgres";
import type { Params } from "@/domain/config";
import type { MarketView } from "@/domain/decide";
import { average, eligibility, extension, relativeVolume, swingHigh, typicalRange, type Bar } from "@/domain/measures";
import { addDays, etDate, marketState, minutes, nthSession, type Session } from "@/domain/time";
import { splitFactor, type Split } from "@/domain/splits";
import { cached, type Db, type Q } from "@/server/db";
import { SECTOR_ETF } from "./apply";

export interface Instrument {
  id: string;
  symbol: string;
  issuerId: string;
  sector: string | null;
  industry: string | null;
}
export interface InstrumentMarket {
  instrument: Instrument;
  bars: Bar[];
  n: number | null;
  ma20: number | null;
  priorClose: number | null;
  swing: (above: number) => number | null;
  quote: { bid: number | null; ask: number | null; last: number | null; at: Date; feed: string } | null;
  relVolume: number | null;
  volumeCutoff: Date | null;
  halted: boolean;
  unresolvedAction: boolean;
  eligible: boolean | null;
  reasons: string[];
  dayMove: number | null;
}
export interface Snapshot {
  now: Date;
  sessions: Session[];
  state: ReturnType<typeof marketState>;
  haltAgeMin: number | null;
  spyMove: number | null;
  sectorMove: Map<string, number>;
  items: Map<string, InstrumentMarket>;
  calendarCovered: boolean;
  /** Companies whose next earnings date is known, so an empty hold period means something. */
  dated: Set<string>;
  splits: Split[];
}
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function loadSessions(sql: Q, now: Date): Promise<Session[]> {
  return (
    await cached<{ d: string; open_at: Date; close_at: Date; early_close: boolean }[]>(
      sql,
      "sessions",
      () =>
        sql`select session_date::text d, open_at, close_at, early_close from desk.sessions where session_date between ${addDays(etDate(now), -120)} and ${addDays(etDate(now), 45)} order by 1`,
    )
  ).map((s) => ({ date: s.d, openAt: s.open_at, closeAt: s.close_at, earlyClose: s.early_close }));
}
/** Splits already in effect and known at `now`. Usually none, so nothing else changes. */
export async function loadSplits(sql: Q, now: Date): Promise<Split[]> {
  return [
    ...(await sql<
      Split[]
    >`select instrument_id as "instrumentId", ex_date::text as "exDate", ratio::float from desk.corporate_actions where kind = 'split' and resolved and available_at <= ${now} and ex_date <= ${etDate(now)}`),
  ];
}
export async function onNewBasis(sql: Q, now: Date, from: string, splits: Split[], bars: Map<string, Bar[]>): Promise<Map<string, Bar[]>> {
  if (!splits.length) return bars;
  const stored = await cached<{ id: string; d: string; at: Date }[]>(
    sql,
    `split-days:${from}`,
    () =>
      sql`select instrument_id id, session_date::text d, max(available_at) at from desk.daily_bars where instrument_id = any(${[...new Set(splits.map((s) => s.instrumentId))]}) and session_date >= ${from} and available_at <= ${now} and not imported and adjustment = 'split' group by 1, 2 order by 1, 2`,
  );
  const at = new Map(stored.map((r) => [`${r.id}|${r.d}`, r.at])),
    today = etDate(now),
    out = new Map(bars);
  for (const id of new Set(splits.map((s) => s.instrumentId))) {
    const own = bars.get(id);
    if (!own) continue;
    out.set(
      id,
      own.map((b) => {
        const k = splitFactor(splits, id, b.date, at.get(`${id}|${b.date}`) ?? now, today);
        return k === 1 ? b : { ...b, open: b.open / k, high: b.high / k, low: b.low / k, close: b.close / k, volume: b.volume * k };
      }),
    );
  }
  return out;
}
interface VolumeRow {
  instrument_id: string;
  feed: string;
  d: string;
  elapsed_min: number;
  cum_volume: string;
  end_at: Date;
  available_at: Date;
}
/** Latest completed bar today, plus the same elapsed minute on earlier full sessions. */
async function volumes(sql: Q, now: Date, today: string, prior: string[], filter: postgres.PendingQuery<any>): Promise<VolumeRow[]> {
  const cur = await cached<VolumeRow[]>(
    sql,
    "volumes:now",
    () => sql`select distinct on (b.instrument_id) b.instrument_id, b.feed, b.session_date::text d, b.elapsed_min, b.cum_volume, b.end_at, b.available_at from desk.intraday_bars b join desk.instruments i on i.id = b.instrument_id
    where b.session_date = ${today} and b.bar_minutes = 15 and b.end_at <= ${now} and b.available_at <= ${now} ${filter} order by b.instrument_id, b.elapsed_min desc`,
  );
  if (!cur.length) return [];
  const old = await cached<VolumeRow[]>(
    sql,
    "volumes:before",
    // Only the minute each stock is compared at. Every stock at every minute would be about 14 times as many rows.
    () => sql`select b.instrument_id, b.feed, b.session_date::text d, b.elapsed_min, b.cum_volume, b.end_at, b.available_at from desk.intraday_bars b
    join unnest(${cur.map((c) => c.instrument_id)}::text[], ${cur.map((c) => c.feed)}::text[], ${cur.map((c) => c.elapsed_min)}::int[]) w(id, feed, elapsed) on b.instrument_id = w.id and b.feed = w.feed and b.elapsed_min = w.elapsed
    where b.session_date = any(${prior}::date[]) and b.bar_minutes = 15 and b.available_at <= ${now} order by b.session_date, b.instrument_id`,
  );
  return [...old, ...cur];
}
const barCache = new Map<string, { window: string; marks: Map<string, string>; bars: Map<string, Bar[]> }>();
/** Completed sessions rarely change, so rows are reused until the stored set visible at `now` differs. Then only the instruments that changed are read again. */
async function dailyBars(sql: Q, now: Date, from: string, last: string): Promise<Map<string, Bar[]>> {
  const where = sql`session_date between ${from} and ${last} and available_at <= ${now} and not imported and adjustment = 'split'`;
  const [v] = await sql<
    { db: string; n: string; at: string | null; sum: string | null }[]
  >`select (select oid::text from pg_database where datname = current_database()) db, count(*) n, max(available_at)::text at, sum(close * (volume % 1009 + 1))::text sum from desk.daily_bars where ${where}`;
  const window = [v!.db, from, last].join("|"),
    key = [window, v!.n, v!.at, v!.sum].join("|"),
    hit = barCache.get(key);
  if (hit) return hit.bars;
  // Read before the rows: a change in between then shows up as a difference next time instead of being missed.
  const marks = new Map(
      (
        await sql<
          { id: string; mark: string }[]
        >`select instrument_id id, md5(string_agg(concat_ws(',', feed, session_date, open, high, low, close, volume), ';' order by feed, session_date)) mark
          from desk.daily_bars where ${where} group by instrument_id`
      ).map((r) => [r.id, r.mark]),
    ),
    base = [...barCache.values()].findLast((c) => c.window === window),
    stale = [...marks].filter(([id, mark]) => base?.marks.get(id) !== mark).map(([id]) => id);
  const rows = stale.length
    ? await sql<
        { id: string; feed: string; bars: [string, number, number, number, number, number][] }[]
      >`select distinct on (instrument_id) instrument_id id, feed, jsonb_agg(jsonb_build_array(session_date, open, high, low, close, volume) order by session_date) bars
    from desk.daily_bars where ${where} ${base ? sql`and instrument_id = any(${stale})` : sql``} group by instrument_id, feed order by instrument_id, max(session_date) desc, feed`
    : [];
  const bars = new Map([...(base?.bars ?? [])].filter(([id]) => marks.has(id)));
  for (const r of rows)
    bars.set(
      r.id,
      r.bars.map(([date, open, high, low, close, volume]) => ({ date, open, high, low, close, volume })),
    );
  if (barCache.size > 7) barCache.delete(barCache.keys().next().value!);
  barCache.set(key, { window, marks, bars });
  return bars;
}
/** Everything here is limited to what had become available by `now`. */
export async function snapshot(sql: Q, now: Date, p: Params, only?: string[]): Promise<Snapshot> {
  const sessions = await loadSessions(sql, now),
    state = marketState(now, sessions),
    today = etDate(now);
  const done = sessions.filter((s) => s.closeAt <= now),
    from = done.at(-21)?.date ?? today,
    last = done.at(-1)?.date ?? today,
    filter = only ? sql`and (i.id = any(${only}) or i.is_benchmark)` : sql``;
  const splits = await loadSplits(sql, now);
  const [ins, bars, quotes, vols, halts, actions, elig, conn, dated] = await Promise.all([
    cached<{ id: string; symbol: string; issuer_id: string; sector: string | null; industry: string | null }[]>(
      sql,
      only ? "instruments:some" : "instruments",
      () => sql`select i.id, i.symbol, i.issuer_id, coalesce(i.benchmark_sector, s.sector) sector, s.industry from desk.instruments i join desk.issuers s on s.id = i.issuer_id
      where i.valid_from <= ${now} and (i.valid_to is null or i.valid_to > ${now}) and (i.is_benchmark or exists (select 1 from desk.daily_bars b where b.instrument_id = i.id) or exists (select 1 from desk.events e where e.issuer_id = i.issuer_id and e.stage <> 'superseded' and e.last_material_at > ${new Date(+now - 10 * 86_400_000)})) ${filter} order by i.id`,
    ),
    dailyBars(sql, now, from, last).then((b) => onNewBasis(sql, now, from, splits, b)),
    sql<
      { instrument_id: string; bid: string; ask: string; last: string; at: Date; feed: string }[]
    >`select i.id instrument_id, q.bid, q.ask, q.last, q.at, q.feed from desk.instruments i cross join lateral
      (select bid, ask, last, at, feed from desk.quotes where instrument_id = i.id and at <= ${now} and received_at <= ${now} and at > ${new Date(+now - 4 * 86_400_000)} order by at desc limit 1) q where i.valid_to is null ${filter}`,
    state.session
      ? volumes(
          sql,
          now,
          today,
          done
            .filter((x) => !x.earlyClose)
            .slice(-20)
            .map((x) => x.date),
          filter,
        )
      : Promise.resolve([]),
    sql<
      { instrument_id: string }[]
    >`select distinct instrument_id from desk.halts where instrument_id is not null and halted_at <= ${now} and observed_at <= ${now} and (resume_at is null or resume_at > ${now}) and halted_at > ${new Date(+now - 30 * 86_400_000)}`,
    sql<
      { instrument_id: string }[]
    >`select distinct instrument_id from desk.corporate_actions where not resolved and available_at <= ${now} and ex_date between ${from} and ${today}`,
    cached<{ instrument_id: string; eligible: boolean; reasons: string[] }[]>(
      sql,
      "eligibility",
      () => sql`select instrument_id, eligible, reasons from desk.eligibility where as_of = ${last} order by instrument_id`,
    ),
    sql<
      { id: string; last_success: Date | null }[]
    >`select id, last_success from desk.connectors where id in ('halts','sim','calendar_events','finnhub_earnings')`,
    cached<{ id: string }[]>(
      sql,
      "dated",
      () => sql`select distinct c.issuer_id id from desk.calendar_events c join desk.instruments i on i.issuer_id = c.issuer_id and i.valid_to is null
        where c.kind = 'earnings' and c.cancelled_at is null and c.available_at <= ${now} and c.on_date >= ${today}
          and (exists (select 1 from desk.eligibility g where g.instrument_id = i.id and g.as_of = ${last} and g.eligible) or exists (select 1 from desk.events e where e.issuer_id = c.issuer_id and e.stage <> 'superseded')) order by 1`,
    ),
  ]);
  const barsBy = bars,
    volBy = Map.groupBy(vols, (v) => v.instrument_id),
    quoteBy = new Map(quotes.map((q) => [q.instrument_id, q])),
    haltSet = new Set(halts.map((h) => h.instrument_id)),
    actSet = new Set(actions.map((a) => a.instrument_id)),
    eligBy = new Map(elig.map((e) => [e.instrument_id, e]));
  const items = new Map<string, InstrumentMarket>();
  for (const i of ins) {
    const own = barsBy.get(i.id) ?? [];
    const current = own.at(-1)?.date === last,
      q = quoteBy.get(i.id),
      vs = volBy.get(i.id) ?? [],
      cur = vs.find((v) => v.d === today),
      row = (v: (typeof vs)[number]) => ({
        date: v.d,
        feed: v.feed,
        barMinutes: 15,
        elapsed: v.elapsed_min,
        cum: +v.cum_volume * splitFactor(splits, i.id, v.d, v.available_at, today),
        complete: true,
      });
    const quote = q ? { bid: num(q.bid), ask: num(q.ask), last: num(q.last), at: q.at, feed: q.feed } : null,
      mid = quote?.bid && quote.ask ? (quote.bid + quote.ask) / 2 : (quote?.last ?? null),
      prior = current ? own.at(-1)!.close : null,
      e = eligBy.get(i.id);
    items.set(i.id, {
      instrument: { id: i.id, symbol: i.symbol, issuerId: i.issuer_id, sector: i.sector, industry: i.industry },
      bars: own,
      n: current ? typicalRange(own) : null,
      ma20: current && own.length >= 20 ? average(own.slice(-20).map((b) => b.close)) : null,
      priorClose: prior,
      swing: (above) => swingHigh(own, above)?.price ?? null,
      quote,
      relVolume: cur ? relativeVolume(row(cur), vs.filter((v) => v.d !== today).map(row), p.relVolumeMinSessions) : null,
      volumeCutoff: cur?.end_at ?? null,
      halted: haltSet.has(i.id),
      unresolvedAction: actSet.has(i.id),
      eligible: e?.eligible ?? null,
      reasons: e?.reasons ?? [],
      dayMove: mid && prior && quote && etDate(quote.at) === today ? mid / prior - 1 : null,
    });
  }
  const move = (symbol: string) => [...items.values()].find((x) => x.instrument.symbol === symbol)?.dayMove ?? null,
    sectorMove = new Map<string, number>();
  for (const [sector, etf] of Object.entries(SECTOR_ETF)) {
    const m = move(etf);
    if (m !== null) sectorMove.set(sector, m);
  }
  const at = conn.filter((c) => ["halts", "sim"].includes(c.id) && c.last_success).map((c) => +c.last_success!),
    fresh = (id: string) => {
      const ok = conn.find((c) => c.id === id)?.last_success;
      return !!ok && +now - +ok < 36 * 3600_000;
    };
  return {
    now,
    sessions,
    state,
    haltAgeMin: at.length ? (+now - Math.max(...at)) / 60_000 : null,
    spyMove: move("SPY"),
    sectorMove,
    items,
    calendarCovered: fresh("calendar_events"),
    dated: new Set(fresh("finnhub_earnings") ? dated.map((d) => d.id) : []),
    splits,
  };
}
export interface Baseline {
  price: number;
  label: string;
  at: Date;
}
/** Last price observable before the release, or the preceding close outside regular hours. */
export async function baselineFor(sql: Q, s: Snapshot, instrumentId: string, publishedAt: Date | null): Promise<Baseline | null> {
  return (await baselinesFor(sql, s, [{ key: "one", instrumentId, publishedAt }])).get("one") ?? null;
}
/** The same for many releases in one question. A hosted database resends the answer only when it changed. */
export async function baselinesFor(
  sql: Q,
  s: Snapshot,
  wants: { key: string; instrumentId: string; publishedAt: Date | null }[],
): Promise<Map<string, Baseline>> {
  const known = wants.flatMap((w) =>
      w.publishedAt && w.publishedAt <= s.now ? [{ ...w, publishedAt: w.publishedAt, st: marketState(w.publishedAt, s.sessions) }] : [],
    ),
    inside = known.filter((w) => w.st.session).sort((a, b) => a.key.localeCompare(b.key)),
    rows = inside.length
      ? await cached<{ key: string; close: string; end_at: Date; available_at: Date }[]>(
          sql,
          `baselines:${wants.length > 1 ? "many" : "one"}`,
          () => sql`select w.key, b.close, b.end_at, b.available_at
          from unnest(${inside.map((w) => w.key)}::text[], ${inside.map((w) => w.instrumentId)}::text[], ${inside.map((w) => w.publishedAt.toISOString())}::text[], ${inside.map((w) => w.st.session!.date)}::text[]) w(key, id, at, day)
          cross join lateral (select close, end_at, available_at from desk.intraday_bars where instrument_id = w.id and end_at <= w.at::timestamptz and session_date = w.day::date and available_at <= ${s.now} order by end_at desc limit 1) b order by w.key`,
        )
      : [],
    bars = new Map(rows.map((r) => [r.key, r])),
    out = new Map<string, Baseline>();
  for (const w of known) {
    const b = w.st.session && bars.get(w.key);
    if (b) {
      out.set(w.key, {
        price: +b.close / splitFactor(s.splits, w.instrumentId, w.st.session!.date, b.available_at, etDate(s.now)),
        label: "last price before the release",
        at: b.end_at,
      });
      continue;
    }
    const prior = w.st.previous,
      bar = prior && s.items.get(w.instrumentId)?.bars.find((x) => x.date === prior.date);
    if (bar) out.set(w.key, { price: bar.close, label: "preceding regular close", at: prior.closeAt });
  }
  return out;
}
export async function binaryInHold(sql: Q, s: Snapshot, issuerId: string, p: Params): Promise<string | null> {
  return (await binariesInHold(sql, s, [issuerId], p)).get(issuerId) ?? null;
}
/** The first scheduled make-or-break date inside the planned hold, for each company that has one. */
export async function binariesInHold(sql: Q, s: Snapshot, issuerIds: string[], p: Params): Promise<Map<string, string>> {
  const end = nthSession(etDate(s.now), p.holdSessions, s.sessions)?.date ?? addDays(etDate(s.now), 14);
  const rows = await sql<
    { issuer_id: string; title: string; d: string }[]
  >`select distinct on (c.issuer_id) c.issuer_id, c.title, c.on_date::text d from desk.calendar_events c where c.issuer_id = any(${issuerIds}) and c.binary_risk and c.cancelled_at is null and c.available_at <= ${s.now} and c.on_date between ${etDate(s.now)} and ${end}
      -- Results due before the open are behind us once that day's report has actually been confirmed.
      and not (c.at is not null and c.at <= ${s.now} and exists (select 1 from desk.events e where e.issuer_id = c.issuer_id and e.family in ('earnings','guidance') and e.stage = 'confirmed' and (e.first_public_at at time zone 'America/New_York')::date = c.on_date and e.first_detected_at <= ${s.now}))
    order by c.issuer_id, c.on_date`;
  return new Map(rows.map((e) => [e.issuer_id, `${e.title} on ${e.d} falls inside the planned hold`]));
}
export function view(s: Snapshot, m: InstrumentMarket, o: { baseline: number | null; binary: string | null; manipulation?: boolean }): MarketView {
  const q = m.quote,
    mid = q?.bid && q.ask ? (q.bid + q.ask) / 2 : null,
    open = s.state.session;
  return {
    phase: s.state.phase,
    minutesSinceOpen: open ? minutes(open.openAt, s.now) : null,
    minutesToClose: open ? minutes(s.now, open.closeAt) : null,
    bid: q?.bid ?? null,
    ask: q?.ask ?? null,
    quoteAgeS: q ? (+s.now - +q.at) / 1000 : null,
    haltAgeMin: s.haltAgeMin,
    halted: m.halted,
    priorClose: m.priorClose,
    ma20: m.ma20,
    extension: o.baseline && m.n && (q?.ask ?? mid) ? extension(q?.ask ?? mid!, o.baseline, m.n) : null,
    relVolume: m.relVolume,
    spy: s.spyMove,
    sector: m.instrument.sector ? (s.sectorMove.get(m.instrument.sector) ?? null) : null,
    eligible: m.eligible,
    eligibilityReasons: m.reasons,
    unresolvedAction: m.unresolvedAction,
    manipulation: o.manipulation ?? false,
    binaryInHold: o.binary,
    calendarCovered: s.calendarCovered || s.dated.has(m.instrument.issuerId),
    observationOnly: false,
  };
}
const LATE = "latest session missing";
/**
 * Judges each stock once its own bar for the last session is in. A day's bars can arrive in pieces over an hour, so a stock whose bar is still on its way is
 * left unjudged, which also blocks it. One that was judged without its bar is judged again when the bar arrives.
 */
export async function refreshEligibility(sql: Db, now: Date, p: Params, configId: string): Promise<number> {
  const sessions = await loadSessions(sql, now),
    done = sessions.filter((s) => s.closeAt <= now),
    last = done.at(-1)?.date;
  if (!last) return 0;
  const rows = await sql<
    {
      id: string;
      type: string;
      status: string;
      active: boolean;
      tradable: boolean | null;
      bars: [string, number, number, number, number, number][] | null;
      feed: string | null;
      unresolved: boolean;
    }[]
  >`
    select i.id, i.security_type type, case when s.kind = 'spac' then 'a SPAC shell' else s.status end status, i.active, i.tradable, b.bars, b.feed, exists (select 1 from desk.corporate_actions c where c.instrument_id = i.id and not c.resolved and c.available_at <= ${now}) unresolved
    from desk.instruments i join desk.issuers s on s.id = i.issuer_id
    left join lateral (select feed, jsonb_agg(jsonb_build_array(session_date, open, high, low, close, volume) order by session_date) bars from desk.daily_bars where instrument_id = i.id and session_date between ${done.at(-p.minSessions)?.date ?? last} and ${last} and available_at <= ${now} and not imported and adjustment = 'split' group by feed order by max(session_date) desc limit 1) b on true
    where i.valid_to is null and not i.is_benchmark and b.bars is not null
      and exists (select 1 from desk.daily_bars d where d.instrument_id = i.id and d.session_date = ${last} and d.available_at <= ${now} and not d.imported and d.adjustment = 'split')
      and not exists (select 1 from desk.eligibility g where g.instrument_id = i.id and g.as_of = ${last} and not ${LATE} = any(g.reasons))`;
  const fixed = await onNewBasis(
    sql,
    now,
    done.at(-p.minSessions)?.date ?? last,
    await loadSplits(sql, now),
    new Map(rows.map((r) => [r.id, (r.bars ?? []).map(([date, open, high, low, close, volume]) => ({ date, open, high, low, close, volume }))])),
  );
  const out = rows.map((r) => {
    const bars = fixed.get(r.id)!,
      e = eligibility(
        {
          bars,
          securityType: r.type,
          issuerStatus: r.status,
          active: r.active,
          tradable: r.tradable,
          unresolvedAction: r.unresolved,
          consolidated: ["sip", "sim"].includes(r.feed ?? ""),
        },
        p,
      );
    if (bars.at(-1)?.date !== last) {
      e.eligible = false;
      e.reasons.push(LATE);
    }
    return {
      as_of: last,
      instrument_id: r.id,
      eligible: e.eligible,
      reasons: e.reasons,
      prior_close: e.priorClose,
      median_dollar_volume: e.medianDollarVolume,
      range_fraction: e.rangeFraction,
      config_id: configId,
    };
  });
  for (let i = 0; i < out.length; i += 2000)
    await sql`insert into desk.eligibility ${sql(out.slice(i, i + 2000))} on conflict (as_of, instrument_id) do update set eligible = excluded.eligible, reasons = excluded.reasons, prior_close = excluded.prior_close,
      median_dollar_volume = excluded.median_dollar_volume, range_fraction = excluded.range_fraction, config_id = excluded.config_id where ${LATE} = any(eligibility.reasons)`;
  return out.length;
}
/** True when a stock has its bar for that session and no judgement that used it. */
export async function awaitsEligibility(sql: Q, session: string, now: Date): Promise<boolean> {
  const [r] =
    await sql`select 1 from desk.daily_bars b where b.session_date = ${session} and not b.imported and b.adjustment = 'split' and b.available_at <= ${now}
    and not exists (select 1 from desk.eligibility e where e.as_of = ${session} and e.instrument_id = b.instrument_id and not ${LATE} = any(e.reasons))
    and not exists (select 1 from desk.instruments i where i.id = b.instrument_id and (i.is_benchmark or i.valid_to is not null)) limit 1`;
  return !!r;
}
