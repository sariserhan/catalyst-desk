import { addTradingMinutes, etDate, nthSession } from "@/domain/time";
import { splitFactor } from "@/domain/splits";
import { cached, type Db } from "@/server/db";
import type { InstrumentMarket, Snapshot } from "./market";
import { SECTOR_ETF } from "./apply";
export const HORIZONS = ["1h", "s1", "s3", "s5", "s10"] as const;
type Mark = { ret: number | null; spy: number | null; sector: number | null; status: "ok" | "missing" };

/** One forward record per event, written when first decided, including rejected and extended ones. */
export async function trackOutcomes(sql: Db, s: Snapshot) {
  await sql`insert into desk.outcomes (event_id, instrument_id, cohort, decided_at, decision_state, reject_reason, family, relation, source_tier, prior_close_move, config_id)
    select distinct on (d.event_id, d.config_id) d.event_id, d.instrument_id, 'config:' || d.config_id, d.decided_at, d.state, d.blockers->0->>'text', e.family, e.relation, (select o.tier from desk.claims c join desk.documents x on x.id = c.document_id join desk.sources o on o.id = x.source_id where c.event_id = e.id order by c.id limit 1), null, d.config_id
    from desk.decisions d join desk.events e on e.id = d.event_id where d.decided_at <= ${s.now} and not exists (select 1 from desk.outcomes o where o.event_id = d.event_id and o.policy is null and o.cohort = 'config:' || d.config_id) order by d.event_id, d.config_id, d.decided_at on conflict do nothing`;
  // Only what this pass can change: a waiting record whose stock has a usable price now or that waited too long, and a started one with a mark due.
  const priced = s.state.phase === "open" ? [...s.items.values()].filter((m) => m.quote?.bid && m.quote.ask && !m.halted).map((m) => m.instrument.id) : [],
    done = s.sessions.filter((x) => x.closeAt <= s.now),
    late = done.at(-3)?.openAt ?? new Date(0),
    by = (n: number) => done.at(-n)?.date ?? "0001-01-01";
  const rows = await cached<
    {
      id: string;
      instrument_id: string;
      decided_at: Date;
      anchor_at: Date | null;
      anchor_price: string | null;
      spy_anchor: string | null;
      sector_anchor: string | null;
      horizons: Record<string, Mark>;
    }[]
  >(
    sql,
    "tracking",
    () =>
      sql`select id, instrument_id, decided_at, anchor_at, anchor_price, spy_anchor, sector_anchor, horizons from desk.outcomes where status = 'tracking' and case when anchor_at is null then instrument_id = any(${priced}::text[]) or decided_at < ${late}
        else (not horizons ? '1h' and anchor_at <= ${new Date(+s.now - 3600_000)}) or exists (select 1 from (values ('s1', ${by(1)}::date), ('s3', ${by(3)}::date), ('s5', ${by(5)}::date), ('s10', ${by(10)}::date)) h(k, d)
          where not horizons ? h.k and (anchor_at at time zone 'America/New_York')::date <= h.d) end order by id`,
  );
  const bench = (symbol: string | undefined) => [...s.items.values()].find((m) => m.instrument.symbol === symbol);
  for (const o of rows) {
    const m = s.items.get(o.instrument_id),
      spy = bench("SPY"),
      etf = bench(SECTOR_ETF[m?.instrument.sector ?? ""]);
    if (!o.anchor_at) {
      const q = m?.quote,
        mid = (x: typeof q) => (x?.bid && x.ask && x.ask > x.bid ? (x.bid + x.ask) / 2 : null);
      if (q && s.state.phase === "open" && q.at > o.decided_at && mid(q) && !m!.halted) {
        const near = (x: InstrumentMarket | undefined) => (x?.quote && Math.abs(+x.quote.at - +q.at) <= 90_000 ? mid(x.quote) : null);
        await sql`update desk.outcomes set anchor_at = ${q.at}, anchor_price = ${mid(q)}, spy_anchor = ${near(spy)}, sector_anchor = ${near(etf)}, prior_close_move = ${m!.dayMove} where id = ${o.id}`;
      } else if (s.sessions.filter((x) => x.openAt > o.decided_at && x.closeAt <= s.now).length >= 3)
        await sql`update desk.outcomes set status = 'missing' where id = ${o.id}`;
      continue;
    }
    const start = etDate(o.anchor_at),
      marks = { ...o.horizons };
    let changed = false;
    for (const h of HORIZONS) {
      if (marks[h]) continue;
      const ses = h === "1h" ? null : nthSession(start, Number(h.slice(1)), s.sessions),
        due = h === "1h" ? addTradingMinutes(o.anchor_at, 60, s.sessions) : (ses?.closeAt ?? null);
      if (!due || due > s.now) continue;
      const price = async (id: string | undefined) => {
        if (!id) return null;
        const [r] =
          h === "1h"
            ? await sql<
                { p: string }[]
              >`select close p from desk.intraday_bars where instrument_id = ${id} and end_at >= ${due} and end_at < ${new Date(+due + 900_000)} and available_at <= ${s.now} order by end_at limit 1`
            : await sql<
                { p: string }[]
              >`select close p from desk.daily_bars where instrument_id = ${id} and session_date = ${ses!.date} and available_at <= ${s.now} and not imported limit 1`;
        return r ? Number(r.p) : null;
      };
      const p = await price(o.instrument_id);
      if (p === null && +s.now - +due < 24 * 3600_000) continue;
      const [a, b] = await Promise.all([price(spy?.instrument.id), price(etf?.instrument.id)]);
      const r = (x: number | null, base: string | null) => (x !== null && base ? x / Number(base) - 1 : null);
      marks[h] = { ret: r(p, o.anchor_price), spy: r(a, o.spy_anchor), sector: r(b, o.sector_anchor), status: p === null ? "missing" : "ok" };
      changed = true;
    }
    if (!changed) continue;
    const complete = HORIZONS.every((h) => marks[h]),
      end = complete ? nthSession(start, 10, s.sessions)!.date : etDate(s.now);
    const [x] = await sql<
      { hi: string | null; lo: string | null; split: boolean }[]
    >`select max(high) hi, min(low) lo, exists (select 1 from desk.corporate_actions where instrument_id = ${o.instrument_id} and ex_date between ${start} and ${end} and available_at <= ${s.now}) split
      from desk.intraday_bars where instrument_id = ${o.instrument_id} and end_at > ${o.anchor_at} and session_date <= ${end} and available_at <= ${s.now}`;
    const ex = (v: string | null) => (v ? Number(v) / Number(o.anchor_price) - 1 : null);
    await sql`update desk.outcomes set horizons = ${sql.json(marks as never)}, mfe = ${ex(x!.hi)}, mae = ${ex(x!.lo)}, status = ${x!.split ? "unscorable" : complete ? (HORIZONS.some((h) => marks[h]!.status === "missing") ? "missing" : "complete") : "tracking"} where id = ${o.id}`;
  }
}
export async function markEquity(sql: Db, s: Snapshot) {
  const rows = await sql<
    { id: string; cash: string; shares: number | null; instrument_id: string | null; entry_price: string | null; entry_at: Date | null }[]
  >`select a.id, a.cash, p.shares, p.instrument_id, p.entry_price, p.entry_at from desk.accounts a left join desk.positions p on p.account_id = a.id and p.kind <> 'manual' and p.status in ('open','exit_pending')`;
  for (const r of rows) {
    const bid = r.instrument_id ? s.items.get(r.instrument_id)?.quote?.bid : null,
      mark = r.instrument_id
        ? bid
          ? bid * splitFactor(s.splits, r.instrument_id, etDate(r.entry_at!), r.entry_at!, etDate(s.now))
          : Number(r.entry_price)
        : 0;
    await sql`insert into desk.equity_marks values (${r.id}, ${s.now}, ${Number(r.cash) + (r.shares ?? 0) * mark}, ${r.cash}) on conflict (account_id, at) do update set equity = excluded.equity, cash = excluded.cash`;
  }
}
