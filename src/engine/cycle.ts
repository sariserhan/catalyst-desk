import { discussionSpike } from "@/domain/attention";
import { minutes, nthSession, etDate } from "@/domain/time";
import type { Params } from "@/domain/config";
import { cached, type Db } from "@/server/db";
import { evaluateEvents, type Evaluated } from "./evaluate";
import { alert, processPositions } from "./journal";
import { snapshot, type Snapshot } from "./market";
import { markEquity, trackOutcomes } from "./outcomes";
import { runShadow } from "./shadow";
import { refreshWatchlist } from "./watchlist";

const HOUR = 3600_000;
/** Rumors are rechecked at 2, 24 and 72 hours and lapse after three quiet sessions. */
async function maintainEvents(sql: Db, s: Snapshot) {
  // A story lapses after three sessions, which is never less than two days, so younger ones are only read when a recheck is due.
  const open = await cached<
    { id: string; stage: string; first_detected_at: Date; last_material_at: Date; milestone_at: Date | null; recheck_at: Date | null }[]
  >(
    sql,
    "open-events",
    () =>
      sql`select id, stage, first_detected_at, last_material_at, milestone_at, recheck_at from desk.events where stage in ('unverified','reported') and first_detected_at <= ${s.now} and (last_material_at < ${new Date(+s.now - 36 * HOUR)} or recheck_at <= ${s.now}) order by id`,
  );
  for (const e of open) {
    const end = nthSession(etDate(e.last_material_at), 3, s.sessions)?.closeAt;
    if (end && s.now >= end && !(e.milestone_at && e.milestone_at > s.now)) {
      await sql`update desk.events set stage = 'expired', expires_at = ${s.now} where id = ${e.id}`;
      await sql`insert into desk.event_transitions (event_id, from_stage, to_stage, cause, at) values (${e.id}, ${e.stage}, 'expired', 'three sessions without new evidence', ${s.now})`;
    } else if (e.recheck_at && e.recheck_at <= s.now) {
      const next = [2, 24, 72].map((h) => new Date(+e.first_detected_at + h * HOUR)).find((d) => d > s.now) ?? null;
      await sql`insert into desk.jobs (dedupe_key, kind, payload, run_after) values (${`recheck:${e.id}:${e.recheck_at.toISOString()}`}, 'recheck', ${sql.json({ eventId: e.id })}, ${s.now}) on conflict do nothing`;
      await sql`update desk.events set recheck_at = ${next} where id = ${e.id}`;
    }
  }
  // One verified hop. The related issuer starts with no claim of its own, so it can only be a lead. Routine filings and staff changes say nothing
  // about a customer or supplier, and one event leads to at most five companies, the ones that can be traded and are traded most.
  await sql`with fresh as (select * from (select row_number() over (partition by e.id order by g.eligible desc nulls last, g.median_dollar_volume desc nulls last, r.id) rank, e.id, e.title, e.first_public_at, r.id rid, r.to_issuer, r.effect, r.mechanism from desk.events e join desk.relationships r on r.from_issuer = e.issuer_id and r.status = 'verified' and r.kind <> 'competitor' and r.available_at <= ${s.now} and r.stated_on > ${new Date(+s.now - 730 * 86_400_000)}
        left join lateral (select g.eligible, g.median_dollar_volume from desk.instruments i join desk.eligibility g on g.instrument_id = i.id where i.issuer_id = r.to_issuer and i.valid_to is null order by g.as_of desc, g.median_dollar_volume desc nulls last limit 1) g on true
      where e.relation = 'direct' and e.stage = 'confirmed' and e.family not in ('insider','management','buyback','other') and e.last_material_at > ${new Date(+s.now - 3 * 86_400_000)} and e.first_detected_at <= ${s.now}) x where rank <= 5),
    made as (insert into desk.events (issuer_id, family, subject_key, title, relation, parent_event_id, relationship_id, stage, direction, first_public_at, first_detected_at, last_material_at)
      select to_issuer, 'related', 'parent:' || id, 'Possible read-through: ' || title, 'second_order', id, rid, 'unverified', case effect when 'same' then 'mixed' else 'unknown' end, first_public_at, ${s.now}, ${s.now} from fresh on conflict do nothing returning id)
    insert into desk.event_transitions (event_id, to_stage, cause, at) select id, 'unverified', 'verified relationship to a confirmed event', ${s.now} from made`;
}
async function eventAlerts(sql: Db, s: Snapshot, since: Date) {
  const rows = await sql<
    { id: string; event_id: string; to_stage: string; title: string; symbol: string }[]
  >`select distinct on (t.id) t.id, t.event_id, t.to_stage, e.title, i.symbol from desk.event_transitions t join desk.events e on e.id = t.event_id join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null
    where t.at > ${since} and t.at <= ${s.now} and t.to_stage in ('confirmed','denied','disputed') and e.relation = 'direct'`;
  for (const r of rows)
    await alert(
      sql,
      {
        key: `event:${r.event_id}:${r.to_stage}`,
        kind: "event",
        severity: r.to_stage === "confirmed" ? "info" : "notice",
        title: `${r.symbol}: ${r.to_stage}`,
        body: r.title,
        eventId: r.event_id,
      },
      s.now,
    );
  // Distinct origins only: reposts of one story count once.
  const talk = await cached<{ issuer_id: string; symbol: string; day: number; n: number }[]>(
    sql,
    "discussion",
    () => sql`with x as (select i.issuer_id, floor(extract(epoch from ${s.now}::timestamptz - d.available_at) / 86400)::int as day, count(distinct d.origin_group_id)::int n from desk.documents d join desk.document_issuers i on i.document_id = d.id and i.status = 'linked' join desk.sources o on o.id = d.source_id and o.tier = 'social'
      where d.available_at > ${new Date(+s.now - 8 * 86_400_000)} and d.available_at <= ${s.now} group by 1, 2) select x.*, n.symbol from x join desk.instruments n on n.issuer_id = x.issuer_id and n.valid_to is null where x.issuer_id in (select issuer_id from x where day = 0 and n >= 5) order by 1, 2`,
  );
  const [began] = talk.length
      ? await sql<{ at: Date | null }[]>`select min(d.available_at) at from desk.documents d join desk.sources o on o.id = d.source_id and o.tier = 'social'`
      : [],
    history = began?.at ? Math.min(7, Math.floor((+s.now - +began.at) / 86_400_000)) : 0;
  for (const [, xs] of Map.groupBy(talk, (t) => t.issuer_id)) {
    const r = discussionSpike(
      xs.find((x) => x.day === 0)!.n,
      Array.from({ length: history }, (_, i) => xs.find((x) => x.day === i + 1)?.n ?? 0),
    );
    if (r.spike)
      await alert(
        sql,
        {
          key: `talk:${xs[0]!.issuer_id}:${etDate(s.now)}`,
          kind: "discussion",
          severity: "info",
          title: `${xs[0]!.symbol}: unusual public discussion`,
          body: `${xs.find((x) => x.day === 0)!.n} separate origins in a day, against a usual ${r.usual}. This is a reason to look, not confirmation.`,
        },
        s.now,
      );
  }
  const moved = await sql<{ instrument_id: string; alert_move: string }[]>`select instrument_id, alert_move from desk.watchlist where alert_move is not null`;
  for (const w of moved) {
    const m = s.items.get(w.instrument_id);
    if (m?.dayMove !== null && m && Math.abs(m.dayMove!) >= Number(w.alert_move))
      await alert(
        sql,
        {
          key: `move:${w.instrument_id}:${etDate(s.now)}`,
          kind: "move",
          severity: "notice",
          title: `${m.instrument.symbol} moved ${(m.dayMove! * 100).toFixed(1)}% today`,
          body: "This passed the threshold you set.",
        },
        s.now,
      );
  }
}
const RENEW = 40;
/** How long after the close a stock's daily check may take. After that its stories are judged without it. */
const CHECK_MS = 3 * 3600_000;
/**
 * Only the newest stories are judged in every round. An older one is judged again after each session, once the daily check of its stock is in, so its reasons
 * never speak of an earlier day. It is also judged again when that check says something else than its last decision did. This takes a few at a time, and once a
 * session is enough: every decision is kept for good. Returns whether more are waiting.
 */
async function renewOlder(
  sql: Db,
  s: Snapshot,
  cfg: { id: string; params: Params },
  o: { deadline?: number; least?: number; cut: () => void },
): Promise<boolean> {
  const last = s.sessions.filter((x) => x.closeAt <= s.now).at(-1);
  if (!last) return false;
  const late = +s.now - +last.closeAt > CHECK_MS;
  const due = (
    await sql<{ id: string; instrument_id: string }[]>`select e.id::text, d.instrument_id from desk.events e
      cross join lateral (select instrument_id, features, decided_at from desk.decisions where event_id = e.id and decided_at <= ${s.now} order by decided_at desc, id desc limit 1) d
      join desk.instruments i on i.id = d.instrument_id and i.valid_to is null left join desk.eligibility g on g.instrument_id = d.instrument_id and g.as_of = ${last.date}
      where e.stage <> 'superseded' and e.first_detected_at <= ${s.now} and e.last_material_at > ${new Date(+s.now - 10 * 86_400_000)}
        and ((d.decided_at < ${last.closeAt} and (g.instrument_id is not null or ${late}))
          or (g.instrument_id is not null and (d.features->'eligible' is distinct from to_jsonb(g.eligible) or d.features->'eligibilityReasons' is distinct from to_jsonb(g.reasons))))
      order by e.last_material_at desc, e.id desc`
  ).filter((e) => s.items.has(e.instrument_id));
  if (!due.length) return false;
  const done = await evaluateEvents(
    sql,
    due.slice(0, RENEW).map((e) => e.id),
    s,
    cfg,
    { ...o, renew: true },
  );
  return done.length > 0 && done.length < due.length;
}
/** One finite pass over stored data. It performs no network requests. */
export async function runCycle(
  sql: Db,
  now: Date,
  cfg: { id: string; params: Params },
  o: { since: Date; shadow: boolean; deadline?: number; least?: number },
): Promise<{ snapshot: Snapshot; evaluated: Evaluated[]; more: boolean }> {
  let cut = false;
  const s = await snapshot(sql, now, cfg.params),
    time = { deadline: o.deadline, least: o.least, cut: () => void (cut = true) };
  // Risk on open positions always comes before anything new.
  await processPositions(sql, s, cfg);
  await maintainEvents(sql, s);
  const events = await cached<{ id: string }[]>(
    sql,
    "current-events",
    () =>
      sql`select id from desk.events where first_detected_at <= ${now} and stage <> 'superseded' and (last_material_at > ${new Date(+now - 10 * 86_400_000)} or milestone_at > ${now}) order by last_material_at desc, id desc limit 150`,
  );
  const evaluated = await evaluateEvents(
    sql,
    events.map((e) => e.id),
    s,
    cfg,
    time,
  );
  if (o.shadow) {
    await runShadow(sql, s, cfg, new Set(evaluated.filter((e) => e.state === "paper_candidate").map((e) => e.eventId)));
    await markEquity(sql, s);
  }
  await trackOutcomes(sql, s);
  await eventAlerts(sql, s, o.since);
  if (o.shadow) await refreshWatchlist(sql, s);
  // Last, so it never delays anything new, and apart from the list above, so an old story starts no simulated trade.
  const more = await renewOlder(sql, s, cfg, time);
  return { snapshot: s, evaluated, more: more || cut };
}
export const dueShadow = (last: Date | null, now: Date) => !last || minutes(last, now) >= 15 || Math.floor(+now / 900_000) !== Math.floor(+last / 900_000);

/** What a full round depends on. */
export interface Arrivals {
  mark: string;
  /** A simulated order is waiting to fill or to close, so every quote and every second counts. */
  waiting: boolean;
}
/**
 * One short line that differs after any stored change a round could act on, whoever made it. Every write gives a row a new `xmin`, so the count and the sum
 * change with each insert, update and delete. The two large price tables use the server's own change counters, which can lag by some seconds.
 */
export async function arrivals(sql: Db): Promise<Arrivals> {
  const tables = [
      "events",
      "claims",
      "evidence",
      "quotes",
      "halts",
      "corporate_actions",
      "calendar_events",
      "eligibility",
      "positions",
      "orders",
      "accounts",
      "relationships",
      "instruments",
      "configs",
    ],
    of = (t: string) => sql`(select count(*) || ':' || coalesce(sum(xmin::text::bigint), 0) from ${sql(`desk.${t}`)})`;
  const [r] = await sql<{ mark: string; waiting: boolean }[]>`select md5(concat_ws('|', ${tables.map((t, i) => (i ? sql`, ${of(t)}` : of(t)))},
      (select sum(hashtext(concat_ws('|', id, sector, industry, status, kind))) from desk.issuers),
      (select string_agg(instrument_id || '=' || alert_move, ',' order by instrument_id) from desk.watchlist where alert_move is not null),
      (select count(*) from desk.documents where deleted_at is not null),
      (select count(*) from desk.document_issuers where status = 'rejected'),
      (select string_agg(relname || (n_tup_ins + n_tup_upd + n_tup_del), ',' order by relname) from pg_stat_user_tables where schemaname = 'desk' and relname in ('daily_bars','intraday_bars'))
    )) mark, exists (select 1 from desk.positions where status in ('pending','exit_pending')) waiting`;
  return { mark: r!.mark, waiting: r!.waiting };
}
export interface Round {
  mark: string;
  phase: string;
  at: Date;
}
/** The clock alone also matters: prices go stale, sessions open and close, rumors lapse. So a quiet stretch never lasts longer than this. */
const QUIET_MS = 2 * 60_000,
  QUIET_CLOSED_MS = 15 * 60_000;
export const nothingNew = (last: Round | undefined, now: Arrivals & { phase: string; at: Date; watching: boolean }) =>
  !!last &&
  !now.waiting &&
  last.mark === now.mark &&
  last.phase === now.phase &&
  now.at >= last.at &&
  +now.at - +last.at < (now.watching ? QUIET_MS : QUIET_CLOSED_MS);
