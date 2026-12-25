import type { Db } from "@/server/db";
import { PREFER } from "@/domain/measures";
import { inIndustry } from "@/domain/themes";
import { etDate, addDays } from "@/domain/time";
import type { Snapshot } from "./market";
const TARGETS: [string, number][] = [
  ["anchor", 50],
  ["upcoming", 30],
  ["activity", 25],
  ["story", 20],
  ["related", 15],
  ["recheck", 10],
];
const LIVE = 25,
  BENCH = 5,
  DWELL_MS = 15 * 60_000;
/** Up to 150 names. Names you hold, pin or set a price alert on are never dropped; empty bucket space goes to the next candidates. */
export async function refreshWatchlist(sql: Db, s: Snapshot) {
  const now = s.now,
    rows = await sql<{ id: string; bucket: string; reason: string; priority: number }[]>`
    select id, bucket, reason, priority::float from (
      select i.id, 'story' bucket, e.title reason, extract(epoch from e.last_material_at) priority from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null and i.security_type in ('common','adr') where e.relation = 'direct' and e.stage in ('unverified','reported','confirmed','disputed') and e.first_detected_at <= ${now} and e.last_material_at > ${new Date(+now - 5 * 86_400_000)}
      union all select i.id, 'related', e.title, extract(epoch from e.last_material_at) from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null and i.security_type in ('common','adr') where e.relation = 'second_order' and e.first_detected_at <= ${now} and e.last_material_at > ${new Date(+now - 5 * 86_400_000)}
      union all select i.id, 'upcoming', c.title || ' on ' || to_char(c.on_date, 'Mon FMDD'), -extract(epoch from c.on_date) from desk.calendar_events c join desk.instruments i on i.issuer_id = c.issuer_id and i.valid_to is null and i.security_type in ('common','adr') where c.cancelled_at is null and c.available_at <= ${now} and c.on_date between ${now}::date and ${now}::date + 30 and (c.added_by <> 'finnhub' or exists (select 1 from desk.eligibility g where g.instrument_id = i.id and g.eligible and g.as_of = (select max(as_of) from desk.eligibility)))
      union all select i.id, 'recheck', e.title, extract(epoch from e.last_material_at) from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null and i.security_type in ('common','adr') where e.stage in ('denied','expired') and e.first_detected_at <= ${now} and e.last_material_at > ${new Date(+now - 10 * 86_400_000)}
      union all (select g.instrument_id, 'anchor', 'High typical dollar volume', g.median_dollar_volume - 1e15 * (case when g.range_fraction between ${PREFER.range[0]} and ${PREFER.range[1]} then 0 else 1 end + case when s.market_cap <= ${PREFER.marketCap} and s.market_cap_as_of >= ${addDays(etDate(now), -PREFER.capDays)} then 1 else 0 end) worth
        from desk.eligibility g join desk.instruments i on i.id = g.instrument_id join desk.issuers s on s.id = i.issuer_id where g.eligible and g.as_of = (select max(as_of) from desk.eligibility) order by worth desc limit 150)) x order by priority desc, id`;
  const active = [...s.items.values()]
    .filter((m) => m.eligible && (m.relVolume ?? 0) >= 1.8)
    .sort((a, b) => b.relVolume! - a.relVolume!)
    .map((m) => ({ id: m.instrument.id, bucket: "activity", reason: `Volume ${m.relVolume!.toFixed(1)}× the usual`, priority: m.relVolume! }));
  const [pref] = await sql<{ value: string[] }[]>`select value from desk.settings where key = 'sectors'`,
    liked = new Set(pref?.value ?? []),
    first = (id: string) => {
      const x = s.items.get(id)?.instrument;
      return x && inIndustry([...liked], x) ? 0 : 1;
    };
  const ranked = liked.size
    ? [...rows, ...active]
        .map((x, i) => ({ x, i }))
        .sort((a, b) => first(a.x.id) - first(b.x.id) || a.i - b.i)
        .map((y) => y.x)
    : [...rows, ...active];
  const chosen = new Map<string, { bucket: string; reason: string }>(),
    spare: { id: string; bucket: string; reason: string }[] = [];
  for (const [bucket, size] of [...TARGETS.slice(3, 4), ...TARGETS.slice(1, 3), ...TARGETS.slice(4), TARGETS[0]!]) {
    let n = 0;
    for (const r of ranked.filter((x) => x.bucket === bucket)) {
      if (chosen.has(r.id)) continue;
      if (n < size) {
        chosen.set(r.id, r);
        n++;
      } else spare.push(r);
    }
  }
  for (const r of spare) if (chosen.size < 150 && !chosen.has(r.id)) chosen.set(r.id, r);
  const keep = await sql<
    { id: string; held: boolean; live_slot: boolean; slot_since: Date | null; pinned: boolean }[]
  >`select coalesce(w.instrument_id, p.instrument_id) id, p.id is not null held, coalesce(w.live_slot, false) live_slot, w.slot_since, coalesce(w.pinned or w.alert_move is not null, false) pinned from desk.watchlist w full join (select id, instrument_id from desk.positions where account_id = 'owner' and status in ('pending','open','exit_pending')) p on p.instrument_id = w.instrument_id`;
  for (const k of keep)
    if (k.held) chosen.set(k.id, { bucket: "held", reason: "Open position" });
    else if (k.pinned && !chosen.has(k.id)) chosen.set(k.id, { bucket: "pinned", reason: "Pinned by you" });
  const weight: Record<string, number> = { held: 0, pinned: 2, story: 1, activity: 3, related: 4, upcoming: 5, recheck: 6, anchor: 7 },
    prior = new Map(keep.map((k) => [k.id, k]));
  const dwell = (id: string) => {
    const k = prior.get(id);
    return k?.live_slot && k.slot_since && +now - +k.slot_since < DWELL_MS ? 0 : 1;
  };
  // A price alert can only go off for a stock with live prices, so what the owner asked to watch comes right after what they hold.
  const turn = (o: { id: string; bucket: string }) => (o.bucket === "held" ? 0 : prior.get(o.id)?.pinned ? 1 : 2);
  const order = [...chosen]
    .map(([id, c], i) => ({ id, ...c, i }))
    .sort((a, b) => turn(a) - turn(b) || dwell(a.id) - dwell(b.id) || weight[a.bucket]! - weight[b.bucket]! || a.i - b.i);
  const live = new Set(order.slice(0, LIVE - BENCH).map((o) => o.id));
  await sql.begin(async (tx) => {
    await tx`delete from desk.watchlist where not pinned and alert_move is null and not (instrument_id = any(${[...chosen.keys()]}))`;
    if (order.length)
      await tx`insert into desk.watchlist ${tx(order.map((o, i) => ({ instrument_id: o.id, bucket: o.bucket, reason: o.reason, priority: order.length - i, live_slot: live.has(o.id), slot_since: live.has(o.id) ? now : null, added_at: now })))}
      on conflict (instrument_id) do update set bucket = excluded.bucket, reason = excluded.reason, priority = excluded.priority, live_slot = excluded.live_slot, slot_since = case when desk.watchlist.live_slot and excluded.live_slot then desk.watchlist.slot_since else excluded.slot_since end`;
  });
}
/** Symbols allowed to consume live quote requests: at most 25 with five benchmarks. */
export async function liveSymbols(sql: Db): Promise<string[]> {
  const names = await sql<
    { symbol: string }[]
  >`select i.symbol from desk.watchlist w join desk.instruments i on i.id = w.instrument_id where w.live_slot order by w.priority desc limit ${LIVE - BENCH}`;
  const bench = await sql<
    { symbol: string }[]
  >`select b.symbol from desk.instruments b left join desk.issuers s on s.sector = b.benchmark_sector left join desk.instruments i on i.issuer_id = s.id left join desk.watchlist w on w.instrument_id = i.id and w.live_slot where b.is_benchmark and b.valid_to is null group by b.id, b.symbol order by b.symbol = 'SPY' desc, count(w.instrument_id) desc, b.symbol limit ${BENCH}`;
  return [...bench, ...names].map((r) => r.symbol);
}
