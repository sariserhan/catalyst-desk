import { prioritize, RULES_ID, standingOf, type Analysis, type Doc, type Dropped } from "@/domain/grounding";
import { sha } from "@/domain/identity";
import type { Stage, Tier } from "@/domain/extract";
import { cached, type Db } from "@/server/db";
import type { Env } from "@/server/env";
import { analyze, marketWatch, modelStatus, warm } from "@/server/local-model";
import { wait } from "./jetstream";

/** Raise this when the instructions or checks change, so older wording is replaced. */
const VERSION = 2;
const STATE: Record<string, string> = {
  paper_candidate: "The stock meets every rule for a paper trade",
  watching: "The stock is being watched and does not qualify yet",
  extended: "The price has already moved too far for a new entry",
  avoid: "The stock is to be avoided for now",
  data_unavailable: "The stock cannot be judged because required data is missing",
  no_setup: "There is no setup in this stock",
};
/** These change from minute to minute. Leaving them out keeps the wording valid between price checks. */
const PASSING = new Set(["closed", "opening", "closing", "quote_missing", "quote_stale", "quote_crossed", "halt_check", "spread", "plan", "coverage"]);
export interface Brief {
  eventId: string;
  decisionId: string;
  state: string;
  docs: Doc[];
  /** Changes only when the evidence does. */
  hash: string;
  /** Changes when the decision or its reasons do. */
  rulesHash: string;
}
/** Everything the model may see about one event, and a fingerprint of it. The app has already decided the standing of each document. */
export async function brief(sql: Db, eventId: string, now: Date): Promise<Brief | null> {
  const [d] = await sql<
    { id: string; state: string; blockers: { code: string; text: string }[]; issuer_id: string }[]
  >`select d.id::text, d.state, d.blockers, e.issuer_id from desk.decisions d join desk.events e on e.id = d.event_id where d.event_id = ${eventId} and d.decided_at <= ${now} order by d.decided_at desc, d.id desc limit 1`;
  if (!d) return null;
  // One document per independent origin, its best source and newest revision. Later posts never displace earlier ones, so repeats are not new evidence.
  const rows = await cached<{ id: string; title: string; excerpt: string; tier: Tier; stage: Stage }[]>(
    sql,
    `brief:${eventId}`,
    () => sql`
    with linked as (select x.id, x.origin_group_id, x.title, x.excerpt, o.tier, k.stage, x.available_at, case o.tier when 'primary' then 0 when 'accountable' then 1 when 'owner' then 2 else 3 end rank
      from desk.claims k join desk.documents x on x.id = k.document_id join desk.sources o on o.id = x.source_id
      where k.event_id = ${eventId} and x.deleted_at is null and x.available_at <= ${now} and o.tier <> 'aggregate'
        and not exists (select 1 from desk.documents n where n.supersedes_id = x.id and n.available_at <= ${now})
        and not exists (select 1 from desk.document_issuers m where m.document_id = x.id and m.issuer_id = ${d.issuer_id} and m.status = 'rejected')),
    best as (select distinct on (origin_group_id) * from linked order by origin_group_id, rank, id),
    placed as (select *, row_number() over (partition by rank order by case when rank = 0 then -extract(epoch from available_at) else extract(epoch from available_at) end, id) n from best)
    select id::text, title, excerpt, tier, stage from placed where n <= 3 order by rank, n`,
  );
  if (!rows.length) return null;
  const reasons = d.blockers
      .filter((b) => !PASSING.has(b.code))
      .map((b) => (b.code === "extended" ? "Already moved too far from the price before the news" : b.text)),
    evidence = prioritize(rows.map((r) => ({ id: r.id, title: r.title, excerpt: r.excerpt, tier: r.tier, standing: standingOf(r.tier, r.stage) }))),
    rules: Doc = { id: RULES_ID, title: STATE[d.state] ?? d.state, excerpt: reasons.length ? `${reasons.join(". ")}.` : "", standing: "rules" };
  return {
    eventId,
    decisionId: d.id,
    state: d.state,
    docs: [...evidence, rules],
    hash: sha(JSON.stringify([VERSION, evidence])),
    rulesHash: sha(JSON.stringify(rules)),
  };
}
export interface Stored {
  status: "ok" | "rejected" | "failed";
  body: Analysis | null;
  reason: string | null;
  dropped: Dropped[];
  attempts: number;
  model: string;
  at: Date;
  /** False once the decision has moved on. The explanation is then left out. */
  explains: boolean;
}
/** Only wording about exactly this evidence is ever shown. */
export async function stored(sql: Db, b: Brief, model: string): Promise<Stored | null> {
  const [r] = await sql<
    Stored[]
  >`select status, body, reason, dropped, attempts, model, at, rules_hash = ${b.rulesHash} explains from desk.analyses where event_id = ${b.eventId} and input_hash = ${b.hash} and model = ${model}`;
  return r ?? null;
}
const RETRY_MS = 30 * 60_000,
  TRIES = 3,
  WARM_MS = 10 * 60_000;
/** What was looked at last time, when nothing needed writing. */
export interface Idle {
  mark: string;
  until: number;
}
const LOOK_AGAIN_MS = 10 * 60_000;
/** What to write next: anything asked for in the app, then the held stock, then the best current ideas. */
async function next(sql: Db, now: Date, model: string, idle?: Idle): Promise<{ b: Brief; job: string | null } | null> {
  const asked = await sql<
    { id: string; event: string }[]
  >`select id::text, payload->>'eventId' event from desk.jobs where kind = 'analysis' and status = 'queued' and run_after <= ${now} order by id limit 5`;
  for (const j of asked) {
    const b = await brief(sql, j.event, now);
    if (b) return { b, job: j.id };
    await sql`update desk.jobs set status = 'failed', last_error = 'nothing to read' where id = ${j.id}`;
  }
  const events = await sql<{ id: string; decision: string; claims: number }[]>`
    select e.id::text, d.id::text decision, (select count(*)::int from desk.claims k where k.event_id = e.id) claims from desk.events e join lateral (select id, state, catalyst_score cs, opportunity_score os from desk.decisions where event_id = e.id and decided_at <= ${now} order by decided_at desc, id desc limit 1) d on true
    where e.stage not in ('superseded','expired') and e.last_material_at > ${new Date(+now - 5 * 86_400_000)} and e.last_material_at <= ${now}
    order by exists (select 1 from desk.positions p join desk.instruments i on i.id = p.instrument_id where p.account_id = 'owner' and p.status in ('pending','open','exit_pending') and i.issuer_id = e.issuer_id) desc,
      case d.state when 'paper_candidate' then 0 when 'watching' then 1 when 'extended' then 2 else 3 end, least(d.cs, d.os) desc, e.id limit 12`;
  // The same decisions on the same evidence need no second look. A slow full look still catches withdrawn documents and failed attempts that are due.
  const mark = JSON.stringify(events);
  if (idle?.mark === mark && +now < idle.until) return null;
  for (const e of events) {
    const b = await brief(sql, e.id, now),
      s = b && (await stored(sql, b, model));
    if (b && (!s || (s.status === "failed" && s.attempts < TRIES && +now - +s.at > RETRY_MS))) return { b, job: null };
  }
  if (idle) Object.assign(idle, { mark, until: +now + LOOK_AGAIN_MS });
  return null;
}
/** Writes at most one analysis. It reads evidence and decisions, and writes only to its own table and its own jobs. */
export async function analyzeNext(sql: Db, e: Env, now: () => Date, stop?: AbortSignal, idle?: Idle): Promise<string | null> {
  const model = e.OLLAMA_MODEL!,
    n = await next(sql, now(), model, idle);
  if (!n) return null;
  const t = Date.now(),
    r = await analyze(e, n.b.docs, n.b.state, stop);
  if (stop?.aborted) return null;
  await sql`insert into desk.analyses ${sql({ event_id: n.b.eventId, decision_id: n.b.decisionId, input_hash: n.b.hash, rules_hash: n.b.rulesHash, model, status: r.status, body: r.status === "ok" ? sql.json(r.analysis as never) : null, reason: r.status === "ok" ? null : r.reason, dropped: sql.json(r.dropped as never), ms: Date.now() - t, at: now() })}
    on conflict (event_id, input_hash, model) do update set decision_id = excluded.decision_id, rules_hash = excluded.rules_hash, status = excluded.status, body = excluded.body, reason = excluded.reason, dropped = excluded.dropped, ms = excluded.ms, at = excluded.at, attempts = desk.analyses.attempts + 1`;
  if (n.job) await sql`update desk.jobs set status = 'done', attempts = attempts + 1 where id = ${n.job}`;
  return `analysis of event ${n.b.eventId}: ${r.status}${r.dropped.length ? `, ${r.dropped.length} points refused` : ""}, ${((Date.now() - t) / 1000).toFixed(0)}s`;
}
/** Runs beside collection and never in front of it. A slow, busy or absent model delays only its own wording. */
export async function runAnalyst(sql: Db, e: Env, stop: AbortSignal, log: (m: string) => void, now = () => new Date()) {
  const idle: Idle = { mark: "", until: 0 };
  let said = "",
    used = 0;
  while (!stop.aborted) {
    let pause = 15_000;
    try {
      const status = await modelStatus(e);
      if (status !== said) log(`local model: ${(said = status)}`);
      if (status === "off") return;
      const done = status === "ready" ? await analyzeNext(sql, e, now, stop, idle) : null;
      if (done) {
        log(done);
        used = Date.now();
      } else if (status === "ready" && e.ENABLE_COLLECTION && marketWatch(now()) && Date.now() - used > WARM_MS) {
        await warm(e, stop);
        used = Date.now();
      }
      pause = done ? 1_000 : 60_000;
    } catch (x) {
      if (!stop.aborted) log(`analysis error: ${(x as Error).message}`);
      pause = 60_000;
    }
    await wait(pause, stop);
  }
}
