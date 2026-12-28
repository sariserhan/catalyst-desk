import { FORMULA_VERSION, paramsSchema, type Params } from "@/domain/config";
import { decide, type Credit, type Facts } from "@/domain/decide";
import { sha } from "@/domain/identity";
import { buildPlan, type Plan } from "@/domain/plan";
import { etDate } from "@/domain/time";
import { cached, cachedGroups, type Db, type Q } from "@/server/db";
import { baselinesFor, binariesInHold, view, type Baseline, type Snapshot } from "./market";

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
/** Reasons that no change in price can remove. While one stands, an event cannot become a paper trade. */
const LASTING = new Set([
  "ineligible",
  "eligibility_missing",
  "corporate_action",
  "manipulation",
  "binary_event",
  "denied",
  "adverse",
  "disputed",
  "expired",
  "unconfirmed",
  "direction",
  "observation_only",
]);
const BLOCKED_EVERY_MS = 2 * 3600_000;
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
interface EvidenceRow {
  event_id: string;
  claim_id: string;
  document_id: string;
  origin: string;
  stance: string;
  independence: string;
  tier: string;
  stage: string;
  facts: { materiality: Credit; materialityRule: string; surprise: Credit; surpriseRule: string; manipulation?: boolean };
}
/** Reads only claims and evidence that were available by the snapshot clock. */
const evidenceOf = (sql: Q, ids: string[], s: Snapshot) => sql<EvidenceRow[]>`
    select c.event_id, c.id claim_id, v.document_id, v.origin_group_id origin, v.stance, v.independence, o.tier, c.stage, c.facts from desk.claims c join desk.evidence v on v.claim_id = c.id join desk.documents d on d.id = v.document_id join desk.sources o on o.id = d.source_id
      join desk.events e on e.id = c.event_id
    where c.event_id = any(${ids}::bigint[]) and v.available_at <= ${s.now} and d.deleted_at is null and not exists (select 1 from desk.document_issuers x where x.document_id = d.id and x.issuer_id = e.issuer_id and x.status = 'rejected') order by c.id, v.document_id, v.origin_group_id, v.stance`;
function eventFacts(e: EventRow, rows: EvidenceRow[], s: Snapshot) {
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
type EventInstrument = EventRow & { instrument_id: string };
interface Loaded {
  events: Map<string, EventInstrument>;
  evidence: Map<string, EvidenceRow[]>;
  adverse: Map<string, { id: string; title: string; last_material_at: Date }[]>;
  binary: Map<string, string>;
  previous: Map<string, { id: string; input_hash: string; lasting: string | null; decided_at: Date }>;
  equity: { cash: number; equity: number };
  baselines: Map<string, Baseline>;
}
/** Everything stored about these events in a few questions, whatever their number. A hosted database resends each answer only when it changed. */
async function load(sql: Db, ids: string[], s: Snapshot, p: Params, account: string, list: string): Promise<Loaded> {
  const name = (k: string) => `evaluate:${k}:${list}`;
  const events = await cached<EventInstrument[]>(
      sql,
      name("events"),
      () => sql`select distinct on (e.id) e.id, e.issuer_id, e.stage, e.direction, e.family, e.first_public_at, e.first_detected_at, e.last_material_at, e.milestone_at, e.expires_at, e.relation, i.id instrument_id
        from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null where e.id = any(${ids}::bigint[]) and e.first_detected_at <= ${s.now} order by e.id, (i.security_type = 'common') desc, i.symbol`,
    ),
    issuers = [...new Set(events.map((e) => e.issuer_id))];
  const [evidence, adverse, binary, previous, equity, baselines] = await Promise.all([
    cachedGroups<EvidenceRow>(sql, name("evidence"), ids, "event_id", (some) => evidenceOf(sql, some, s)),
    cached<{ id: string; issuer_id: string; title: string; last_material_at: Date }[]>(
      sql,
      name("adverse"),
      () => sql`select id, issuer_id, title, last_material_at from desk.events where issuer_id = any(${issuers}) and direction = 'negative' and stage = 'confirmed' and relation = 'direct'
        and first_detected_at <= ${s.now} and last_material_at <= ${s.now} order by last_material_at desc, id desc`,
    ),
    binariesInHold(sql, s, issuers, p),
    cached<{ event_id: string; id: string; input_hash: string; lasting: string | null; decided_at: Date }[]>(
      sql,
      name("previous"),
      () =>
        sql`select x.id event_id, d.id, d.input_hash, d.lasting, d.decided_at from unnest(${ids}::bigint[]) x(id) cross join lateral (select id, input_hash, inputs->>'lasting' lasting, decided_at from desk.decisions where event_id = x.id order by decided_at desc, id desc limit 1) d order by x.id`,
    ),
    equityOf(sql, account, s),
    baselinesFor(
      sql,
      s,
      events.map((e) => ({ key: String(e.id), instrumentId: e.instrument_id, publishedAt: e.first_public_at })),
    ),
  ]);
  return {
    events: new Map(events.map((e) => [String(e.id), e])),
    evidence: Map.groupBy(evidence, (r) => String(r.event_id)),
    adverse: Map.groupBy(adverse, (r) => r.issuer_id),
    binary,
    previous: new Map(previous.map((r) => [String(r.event_id), r])),
    equity,
    baselines,
  };
}
export async function evaluateEvent(
  sql: Db,
  eventId: string | number,
  s: Snapshot,
  cfg: { id: string; params: Params },
  account = "owner",
): Promise<Evaluated | null> {
  return (await evaluateEvents(sql, [eventId], s, cfg, { account }))[0] ?? null;
}
export async function evaluateEvents(
  sql: Db,
  eventIds: (string | number)[],
  s: Snapshot,
  cfg: { id: string; params: Params },
  /**
   * `renew` records a decision even where the usual rules would keep the last one. `least` is the time in ms this step gets once its data is loaded, even past
   * the deadline: a slow connection must not leave stories unjudged. `cut` is called if time runs out before the end.
   */
  o: { account?: string; deadline?: number; least?: number; renew?: boolean; cut?: () => void } = {},
): Promise<Evaluated[]> {
  const ids = [...new Set(eventIds.map(String))],
    out: Evaluated[] = [];
  if (!ids.length) return out;
  const known = await load(sql, ids, s, cfg.params, o.account ?? "owner", o.renew ? "renewed" : ids.length > 1 ? "all" : "one");
  const until = o.deadline && Math.max(o.deadline, o.least ? Date.now() + o.least : 0);
  for (const id of ids) {
    if (until && Date.now() > until) {
      o.cut?.();
      break;
    }
    const r = await evaluateOne(sql, id, s, cfg, known, o.renew);
    if (r) out.push(r);
  }
  return out;
}
async function evaluateOne(
  sql: Db,
  eventId: string,
  s: Snapshot,
  cfg: { id: string; params: Params },
  known: Loaded,
  renew = false,
): Promise<Evaluated | null> {
  const e = known.events.get(eventId);
  const m = e && s.items.get(e.instrument_id);
  if (!e || !m) return null;
  const p = cfg.params,
    ev = eventFacts(e, known.evidence.get(eventId) ?? [], s),
    base = known.baselines.get(eventId) ?? null,
    binary = known.binary.get(e.issuer_id) ?? null,
    eq = known.equity,
    since = new Date(+e.first_detected_at - 3 * 86_400_000),
    adverse =
      e.direction === "negative" ? null : (known.adverse.get(e.issuer_id)?.find((a) => String(a.id) !== eventId && a.last_material_at > since)?.title ?? null);
  const v = view(s, m, { baseline: base?.price ?? null, binary, manipulation: ev.manipulation });
  v.observationOnly = m.instrument.sector === "Healthcare" && e.family === "regulatory";
  const ask = m.quote?.ask ?? null,
    built = ask && m.n ? buildPlan({ ask, n: m.n, swing: m.swing(ask), ...eq }, p) : { reject: "No usable price or typical range" },
    plan = "plan" in built ? built.plan : null;
  const d = decide({ ...ev.facts, adverse }, v, plan, "reject" in built ? built.reject : null, p);
  // What the evidence and the lasting reasons say, without anything that moves with the price.
  const standing = d.blockers.map((b) => b.code).filter((c) => LASTING.has(c)),
    lasting = standing.length ? sha(JSON.stringify([standing, d.catalystScore, d.catalystCoverage, ev.inputs, cfg.id])) : null;
  const inputs = {
    lasting,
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
  const prev = known.previous.get(eventId);
  if (
    !renew &&
    prev &&
    prev.input_hash === shape &&
    +s.now - +prev.decided_at < (d.state === "paper_candidate" ? 15 : 60) * 60_000 &&
    etDate(prev.decided_at) === etDate(s.now)
  )
    return { ...result, decisionId: prev.id };
  // A stale quote or a wider spread changes nothing about an event that is blocked anyway, so it is not worth a new record every minute.
  if (!renew && prev && lasting && prev.lasting === lasting && +s.now - +prev.decided_at < BLOCKED_EVERY_MS && etDate(prev.decided_at) === etDate(s.now))
    return { ...result, decisionId: prev.id };
  if (!renew && prev && prev.input_hash === shape && s.state.phase !== "open") return { ...result, decisionId: prev.id };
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
