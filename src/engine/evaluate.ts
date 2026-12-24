import { FORMULA_VERSION, paramsSchema, type Params } from "@/domain/config";
import { decide, type Credit, type Facts } from "@/domain/decide";
import { sha } from "@/domain/identity";
import { buildPlan, type Plan } from "@/domain/plan";
import { etDate } from "@/domain/time";
import type { Db, Q } from "@/server/db";
import { baselineFor, binaryInHold, view, type Snapshot } from "./market";

export async function currentConfig(sql: Db, now: Date): Promise<{ id: string; params: Params }> {
  const [c] = await sql<{ id: string; params: unknown }[]>`select id, params from desk.configs order by id desc limit 1`;
  if (c) return { id: c.id, params: paramsSchema.parse(c.params) };
  return saveConfig(sql, paramsSchema.parse({}), "initial research assumptions", now);
}
export async function saveConfig(sql: Db, params: Params, reason: string, now: Date) {
  const hash = sha(JSON.stringify([FORMULA_VERSION, params, reason, +now]));
  const [c] = await sql<
    { id: string }[]
  >`insert into desk.configs (hash, params, reason, created_at) values (${hash}, ${sql.json(params)}, ${reason}, ${now}) on conflict (hash) do update set hash = excluded.hash returning id`;
  return { id: c!.id, params };
}
export async function equityOf(sql: Q, account: string, s: Snapshot): Promise<{ equity: number; cash: number }> {
  const [a] = await sql<{ cash: string }[]>`select cash from desk.accounts where id = ${account}`;
  const [p] = await sql<
    { shares: number; instrument_id: string; entry_price: string }[]
  >`select shares, instrument_id, entry_price from desk.positions where account_id = ${account} and kind <> 'manual' and status in ('open','exit_pending')`;
  const cash = Number(a?.cash ?? 0),
    mark = p ? (s.items.get(p.instrument_id)?.quote?.bid ?? Number(p.entry_price)) : 0;
  return { cash, equity: cash + (p ? p.shares * mark : 0) };
}
interface EventRow {
  id: string;
  issuer_id: string;
  stage: string;
  direction: string;
  family: string;
  first_public_at: Date | null;
  first_detected_at: Date;
  last_material_at: Date;
  milestone_at: Date | null;
  expires_at: Date | null;
  relation: string;
}
/** Reads only claims and evidence that were available by the snapshot clock. */
export async function eventFacts(sql: Q, e: EventRow, s: Snapshot) {
  const rows = await sql<
    {
      claim_id: string;
      document_id: string;
      origin: string;
      stance: string;
      independence: string;
      tier: string;
      stage: string;
      facts: { materiality: Credit; materialityRule: string; surprise: Credit; surpriseRule: string; manipulation?: boolean };
    }[]
  >`
    select c.id claim_id, v.document_id, v.origin_group_id origin, v.stance, v.independence, o.tier, c.stage, c.facts from desk.claims c join desk.evidence v on v.claim_id = c.id join desk.documents d on d.id = v.document_id join desk.sources o on o.id = d.source_id
    where c.event_id = ${e.id} and v.available_at <= ${s.now} and d.deleted_at is null and not exists (select 1 from desk.document_issuers x where x.document_id = d.id and x.issuer_id = ${e.issuer_id} and x.status = 'rejected') order by c.id`;
  const support = rows.filter((r) => r.stance === "supports"),
    primary = support.filter((r) => r.tier === "primary" && r.stage === "confirmed"),
    best = primary.length ? primary : support;
  const pick = (k: "materiality" | "surprise") => best.filter((r) => r.facts[k] !== null).sort((a, b) => b.facts[k]! - a.facts[k]!)[0] ?? best[0];
  const m = pick("materiality"),
    u = pick("surprise"),
    since = s.sessions.filter((x) => x.closeAt > e.last_material_at && x.openAt <= s.now).length;
  const facts: Facts = {
    materiality: m?.facts.materiality ?? null,
    materialityRule: m?.facts.materialityRule ?? "No evidence",
    surprise: u?.facts.surprise ?? null,
    surpriseRule: u?.facts.surpriseRule ?? "No evidence",
    stage: e.stage,
    direction: e.direction,
    hasPrimary: primary.length > 0,
    accountable: support.some((r) => ["primary", "accountable"].includes(r.tier)),
    independentRoots: new Set(support.filter((r) => r.independence === "root" && r.tier !== "aggregate").map((r) => r.origin)).size,
    discredited: e.stage === "denied",
    sessionsSinceNew: Math.max(0, since - 1),
    milestoneSessions: e.milestone_at ? (e.milestone_at < s.now ? -1 : s.sessions.filter((x) => x.openAt > s.now && x.openAt <= e.milestone_at!).length) : null,
    expired: e.stage === "expired" || (!!e.expires_at && e.expires_at <= s.now),
  };
  return {
    facts,
    manipulation: rows.some((r) => r.facts.manipulation),
    inputs: { claims: [...new Set(rows.map((r) => r.claim_id))], documents: [...new Set(rows.map((r) => r.document_id))] },
  };
}
/** A confirmed adverse disclosure about the same company, however good this event looks on its own. */
export async function adverseNews(sql: Q, issuerId: string, eventId: string | null, since: Date, now: Date): Promise<string | null> {
  const [a] = await sql<
    { title: string }[]
  >`select title from desk.events where issuer_id = ${issuerId} and id <> ${eventId ?? 0} and direction = 'negative' and stage = 'confirmed' and relation = 'direct' and first_detected_at <= ${now} and last_material_at <= ${now} and last_material_at > ${since} order by last_material_at desc limit 1`;
  return a?.title ?? null;
}
export interface Evaluated {
  decisionId: string | null;
  state: string;
  instrumentId: string;
  eventId: string;
  plan: Plan | null;
  minScore: number;
  coverage: number;
  extension: number | null;
}
export async function evaluateEvent(
  sql: Db,
  eventId: string | number,
  s: Snapshot,
  cfg: { id: string; params: Params },
  account = "owner",
): Promise<Evaluated | null> {
  const [e] = await sql<
    (EventRow & { instrument_id: string })[]
  >`select e.*, i.id instrument_id from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null where e.id = ${eventId} and e.first_detected_at <= ${s.now} order by (i.security_type = 'common') desc, i.symbol limit 1`;
  const m = e && s.items.get(e.instrument_id);
  if (!e || !m) return null;
  const p = cfg.params,
    [ev, base, binary, eq, adverse] = await Promise.all([
      eventFacts(sql, e, s),
      baselineFor(sql, s, m.instrument.id, e.first_public_at),
      binaryInHold(sql, s, e.issuer_id, p),
      equityOf(sql, account, s),
      e.direction === "negative" ? null : adverseNews(sql, e.issuer_id, e.id, new Date(+e.first_detected_at - 3 * 86_400_000), s.now),
    ]);
  const v = view(s, m, { baseline: base?.price ?? null, binary, manipulation: ev.manipulation });
  v.observationOnly = m.instrument.sector === "Healthcare" && e.family === "regulatory";
  const ask = m.quote?.ask ?? null,
    built = ask && m.n ? buildPlan({ ask, n: m.n, swing: m.swing(ask), ...eq }, p) : { reject: "No usable price or typical range" },
    plan = "plan" in built ? built.plan : null;
  const d = decide({ ...ev.facts, adverse }, v, plan, "reject" in built ? built.reject : null, p);
  const inputs = {
    ...ev.inputs,
    quoteAt: m.quote?.at ?? null,
    quoteFeed: m.quote?.feed ?? null,
    barsThrough: m.bars.at(-1)?.date ?? null,
    baseline: base,
    volumeCutoff: m.volumeCutoff,
    benchmarkSector: m.instrument.sector,
  };
  const shape = sha(
      JSON.stringify([
        d.state,
        d.catalystScore,
        d.opportunityScore,
        d.catalystCoverage,
        d.opportunityCoverage,
        d.blockers.map((b) => b.code),
        ev.inputs,
        cfg.id,
      ]),
    ),
    result = {
      state: d.state,
      instrumentId: m.instrument.id,
      eventId: String(e.id),
      plan,
      minScore: Math.min(d.catalystScore, d.opportunityScore),
      coverage: Math.min(d.catalystCoverage, d.opportunityCoverage),
      extension: v.extension,
    };
  const [prev] = await sql<
    { id: string; input_hash: string; decided_at: Date }[]
  >`select id, input_hash, decided_at from desk.decisions where event_id = ${e.id} order by decided_at desc, id desc limit 1`;
  if (
    prev &&
    prev.input_hash === shape &&
    +s.now - +prev.decided_at < (d.state === "paper_candidate" ? 15 : 60) * 60_000 &&
    etDate(prev.decided_at) === etDate(s.now)
  )
    return { ...result, decisionId: prev.id };
  if (prev && prev.input_hash === shape && s.state.phase !== "open") return { ...result, decisionId: prev.id };
  const json = (x: unknown) => sql.json(JSON.parse(JSON.stringify(x)));
  const [made] = await sql<
    { id: string }[]
  >`insert into desk.decisions (event_id, instrument_id, decided_at, state, catalyst_score, catalyst_coverage, opportunity_score, opportunity_coverage, components, features, inputs, blockers, plan, config_id, formula_version, input_hash, supersedes_id)
    values (${e.id}, ${m.instrument.id}, ${s.now}, ${d.state}, ${d.catalystScore}, ${d.catalystCoverage}, ${d.opportunityScore}, ${d.opportunityCoverage}, ${json({ catalyst: d.catalyst, opportunity: d.opportunity })}, ${json({ ...v, n: m.n, facts: ev.facts })}, ${json(inputs)}, ${json(d.blockers)}, ${plan ? json(plan) : null}, ${cfg.id}, ${FORMULA_VERSION}, ${shape}, ${prev?.id ?? null}) returning id`;
  return { ...result, decisionId: made!.id };
}
export const rank = (xs: Evaluated[]) =>
  [...xs].sort(
    (a, b) => b.minScore - a.minScore || b.coverage - a.coverage || (a.extension ?? 9) - (b.extension ?? 9) || Number(a.eventId) - Number(b.eventId),
  );
