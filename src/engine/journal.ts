import type { Params } from "@/domain/config";
import { marketBlockers } from "@/domain/decide";
import { barExit, buildPlan, cashFlow, realized, slipped, type Plan } from "@/domain/plan";
import { splitFactor } from "@/domain/splits";
import { etDate, nthSession } from "@/domain/time";
import type { Db, Tx } from "@/server/db";
import { baselineFor, binaryInHold, view, type InstrumentMarket, type Snapshot } from "./market";
import { adverseNews, evaluateEvent } from "./evaluate";

type Cfg = { id: string; params: Params };
export type StoredPlan = Plan & { baseline: number | null };
interface Position {
  id: string;
  account_id: string;
  instrument_id: string;
  event_id: string | null;
  kind: string;
  status: string;
  plan: StoredPlan;
  shares: number;
  entry_price: string | null;
  entry_at: Date | null;
  fees: string;
  risk_state: string;
}
const ACTIVE = ["pending", "open", "exit_pending"];

export async function alert(
  sql: Db | Tx,
  a: { key: string; kind: string; severity: "info" | "notice" | "urgent"; title: string; body: string; eventId?: string | null; positionId?: string | null },
  now: Date,
) {
  await sql`insert into desk.alerts (dedupe_key, kind, severity, title, body, event_id, position_id, created_at, last_at) values (${a.key}, ${a.kind}, ${a.severity}, ${a.title}, ${a.body}, ${a.eventId ?? null}, ${a.positionId ?? null}, ${now}, ${now})
    on conflict (dedupe_key) do update set repeats = desk.alerts.repeats + 1, last_at = excluded.last_at`;
}
/** Account rules that apply to every new entry, owner or shadow. */
export async function entryRefusal(sql: Db | Tx, account: string, instrumentId: string, eventId: string | null, now: Date, p: Params): Promise<string | null> {
  const day = etDate(now);
  const [a] = await sql<{ active: number; same_day: number; same_event: number; loss: string; start: string }[]>`select
    (select count(*)::int from desk.positions where account_id = ${account} and status in ${sql(ACTIVE)}) active,
    (select count(*)::int from desk.positions where account_id = ${account} and instrument_id = ${instrumentId} and status = 'closed' and (exit_at at time zone 'America/New_York')::date = ${day}) same_day,
    (select count(*)::int from desk.positions where account_id = ${account} and instrument_id = ${instrumentId} and event_id = ${eventId} and status = 'closed') same_event,
    (select coalesce(sum(realized), 0) from desk.positions where account_id = ${account} and status = 'closed' and kind <> 'manual' and (exit_at at time zone 'America/New_York')::date = ${day}) loss,
    (select cash from desk.accounts where id = ${account}) start`;
  if (a!.active) return "A position is already open or pending";
  if (a!.same_day) return "This symbol was exited today. Re-entry waits for the next session";
  if (a!.same_event) return "This thesis was already traded. Re-entry needs a fresh one";
  const opening = Number(a!.start) - Number(a!.loss);
  return Number(a!.loss) < 0 && -Number(a!.loss) >= opening * p.dailyLossStop ? "The daily loss pause is active" : null;
}
export async function openIntent(
  sql: Db,
  i: {
    account: string;
    kind: "paper" | "shadow";
    instrumentId: string;
    eventId: string | null;
    decisionId: string | null;
    plan: Plan;
    baseline: number | null;
    thesis: string;
  },
  now: Date,
  cfg: Cfg,
): Promise<{ positionId: string } | { reject: string }> {
  try {
    return await sql.begin(async (tx) => {
      await tx`select 1 from desk.accounts where id = ${i.account} for update`;
      const no = await entryRefusal(tx, i.account, i.instrumentId, i.eventId, now, cfg.params);
      if (no) return { reject: no };
      const [p] = await tx<
        { id: string }[]
      >`insert into desk.positions (account_id, instrument_id, event_id, decision_id, kind, status, plan, thesis, shares, created_at, config_id)
        values (${i.account}, ${i.instrumentId}, ${i.eventId}, ${i.decisionId}, ${i.kind}, 'pending', ${tx.json({ ...i.plan, baseline: i.baseline } as never)}, ${i.thesis}, ${i.plan.shares}, ${now}, ${cfg.id}) returning id`;
      await tx`insert into desk.orders (position_id, side, status, created_at, eligible_at, expires_at) values (${p!.id}, 'buy', 'pending', ${now}, ${new Date(+now + cfg.params.reactionDelayS * 1000)}, ${new Date(+now + cfg.params.intentTimeoutMin * 60_000)})`;
      return { positionId: p!.id };
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return { reject: "A position is already open or pending" };
    throw e;
  }
}
/** The owner's button. The card is re-evaluated now; what the page showed earlier is not trusted. */
export async function openPaper(sql: Db, eventId: string, s: Snapshot, cfg: Cfg) {
  const e = await evaluateEvent(sql, eventId, s, cfg);
  if (!e || e.state !== "paper_candidate" || !e.plan) return { reject: "This no longer qualifies" };
  const [ev] = await sql<{ title: string; first_public_at: Date | null }[]>`select title, first_public_at from desk.events where id = ${eventId}`;
  const base = await baselineFor(sql, s, e.instrumentId, ev!.first_public_at);
  return openIntent(
    sql,
    {
      account: "owner",
      kind: "paper",
      instrumentId: e.instrumentId,
      eventId,
      decisionId: e.decisionId,
      plan: e.plan,
      baseline: base?.price ?? null,
      thesis: ev!.title,
    },
    s.now,
    cfg,
  );
}
export async function cancelIntent(sql: Db, positionId: string, reason: string, now: Date): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [p] =
      await tx`update desk.positions set status = 'cancelled', exit_reason = ${reason}, exit_at = ${now} where id = ${positionId} and status = 'pending' returning id`;
    if (p)
      await tx`update desk.orders set status = 'cancelled', reason = ${reason}, closed_at = ${now} where position_id = ${positionId} and status = 'pending'`;
    return !!p;
  });
}
/** Advances every active simulated position. Uses only quotes observed after the order could act. */
export async function processPositions(sql: Db, s: Snapshot, cfg: Cfg): Promise<void> {
  const rows = await sql<
    Position[]
  >`select id, account_id, instrument_id, event_id, kind, status, plan, shares, entry_price, entry_at, fees, risk_state from desk.positions where status in ${sql(ACTIVE)} order by id`;
  for (const p of rows) {
    const m = s.items.get(p.instrument_id);
    if (p.status === "pending") await tryFill(sql, p, m, s, cfg);
    else await monitor(sql, p, m, s, cfg);
  }
}
async function tryFill(sql: Db, p: Position, m: InstrumentMarket | undefined, s: Snapshot, cfg: Cfg) {
  const [o] = await sql<
    { id: string; eligible_at: Date; expires_at: Date }[]
  >`select id, eligible_at, expires_at from desk.orders where position_id = ${p.id} and side = 'buy' and status = 'pending'`;
  if (!o) return;
  const cancel = (why: string) => cancelIntent(sql, p.id, why, s.now),
    P = cfg.params,
    q = m?.quote;
  if (s.now > o.expires_at) return void (await cancel("No eligible quote arrived in time"));
  if (p.event_id && p.account_id !== "shadow:rumor") {
    const [e] = await sql<{ stage: string }[]>`select stage from desk.events where id = ${p.event_id}`;
    if (["denied", "disputed", "superseded"].includes(e!.stage)) return void (await cancel(`The thesis changed: the claim is ${e!.stage}`));
    const [i] = await sql<{ issuer_id: string }[]>`select issuer_id from desk.instruments where id = ${p.instrument_id}`,
      bad = await adverseNews(sql, i!.issuer_id, p.event_id, new Date(+o.eligible_at - P.reactionDelayS * 1000), s.now);
    if (bad) return void (await cancel(`The thesis changed: ${bad}`));
  }
  if (s.now < o.eligible_at || !m || !q || q.at < o.eligible_at) return;
  const [ev] = await sql<{ issuer_id: string }[]>`select issuer_id from desk.instruments where id = ${p.instrument_id}`;
  const v = view(s, m, { baseline: p.plan.baseline, binary: await binaryInHold(sql, s, ev!.issuer_id, P) }),
    bad = marketBlockers(v, P)[0];
  if (bad) return void (await cancel(bad.text));
  if (q.bid! <= p.plan.stop) return void (await cancel("The invalidation price was reached first"));
  if (q.ask! > p.plan.maxEntry) return void (await cancel("Price moved outside the frozen plan"));
  await sql.begin(async (tx) => {
    const [a] = await tx<{ cash: string }[]>`select cash from desk.accounts where id = ${p.account_id} for update`,
      cash = Number(a!.cash),
      sized = buildPlan({ ask: q.ask!, n: m.n ?? 0.01, swing: null, cash, equity: cash, frozen: p.plan }, P);
    const shares = "plan" in sized && sized.plan.ratio >= P.minRewardRisk ? Math.min(p.shares, sized.plan.shares) : 0;
    if (!shares) {
      await tx`update desk.positions set status = 'cancelled', exit_reason = 'No valid size at the fill price', exit_at = ${s.now} where id = ${p.id}`;
      await tx`update desk.orders set status = 'cancelled', closed_at = ${s.now} where id = ${o.id}`;
      return;
    }
    const price = slipped("buy", q.ask!, P.slippageBps),
      [won] = await tx`update desk.orders set status = 'filled', closed_at = ${q.at} where id = ${o.id} and status = 'pending' returning id`;
    if (!won) return;
    await tx`insert into desk.fills (order_id, position_id, side, shares, raw_price, price, fee, basis, observed_at) values (${o.id}, ${p.id}, 'buy', ${shares}, ${q.ask}, ${price}, ${P.feePerSide}, 'quote', ${q.at})`;
    await tx`update desk.positions set status = 'open', shares = ${shares}, entry_price = ${price}, entry_at = ${q.at}, fees = ${P.feePerSide} where id = ${p.id}`;
    await tx`update desk.accounts set cash = cash + ${cashFlow("buy", price, shares, P.feePerSide)} where id = ${p.account_id}`;
  });
}
async function monitor(sql: Db, p: Position, m: InstrumentMarket | undefined, s: Snapshot, cfg: Cfg) {
  const P = cfg.params,
    q = m?.quote,
    fresh = !!q && s.state.phase === "open" && (+s.now - +q.at) / 1000 <= P.quoteMaxAgeS && q.at > p.entry_at! && !!q.bid && !!q.ask && q.ask > q.bid,
    reasons: { code: string; urgent: boolean; text: string }[] = [];
  const last = nthSession(etDate(p.entry_at!), P.holdSessions, s.sessions),
    session = s.state.session,
    toClose = session ? (+session.closeAt - +s.now) / 60_000 : null,
    dueLast = !!last && (etDate(s.now) > last.date || (etDate(s.now) === last.date && toClose !== null && toClose <= 15) || s.now >= last.closeAt);
  // After a split the quote is restated on the entry basis, so the frozen plan and share count still apply.
  const k = splitFactor(s.splits, p.instrument_id, etDate(p.entry_at!), p.entry_at!, etDate(s.now)),
    bid = fresh ? q!.bid! * k : null;
  if (k !== 1)
    reasons.push({
      code: "split",
      urgent: false,
      text: `A ${k > 1 ? `${k}-for-1 split` : "reverse split"} took effect. Prices here are restated to match your entry`,
    });
  let exit: string | null = p.status === "exit_pending" ? "time" : null;
  if (p.event_id) {
    const [e] = await sql<{ stage: string }[]>`select stage from desk.events where id = ${p.event_id}`;
    if (["denied", "disputed"].includes(e!.stage)) {
      reasons.push({ code: `thesis_${e!.stage}`, urgent: true, text: `The claim behind this position is ${e!.stage}` });
      if (p.kind === "shadow") exit ??= "thesis";
    }
  }
  const adverse = await sql<
    { id: string; title: string }[]
  >`select e.id, e.title from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id where i.id = ${p.instrument_id} and e.direction = 'negative' and e.stage = 'confirmed' and e.last_material_at > ${p.entry_at} and e.last_material_at <= ${s.now} limit 3`;
  for (const a of adverse) reasons.push({ code: `adverse_${a.id}`, urgent: true, text: `Adverse disclosure: ${a.title}` });
  if (m?.halted) reasons.push({ code: "halted", urgent: true, text: "Trading is halted. No simulated fill is possible" });
  else if (s.state.phase === "open" && !fresh) reasons.push({ code: `no_data_${etDate(s.now)}`, urgent: true, text: "Fresh price data is missing" });
  if (bid !== null && p.plan.stop && bid <= p.plan.stop) {
    exit = "stop";
    reasons.push({ code: "stop", urgent: true, text: "The invalidation price was breached" });
  } else if (bid !== null && p.plan.target && bid >= p.plan.target) {
    exit ??= "target";
    reasons.push({ code: "target", urgent: false, text: "The target was reached" });
  }
  if (dueLast) {
    exit ??= "time";
    reasons.push({ code: "time", urgent: true, text: "The ten-session limit has been reached" });
  }
  if (toClose !== null && toClose <= 30 && toClose > 0)
    reasons.push({ code: `overnight_${etDate(s.now)}`, urgent: false, text: "Overnight review: check news, scheduled events and the reason to hold" });
  const risk = exit || reasons.some((r) => r.urgent && r.code !== `no_data_${etDate(s.now)}`) ? "exit_review" : reasons.length ? "review" : "hold";
  if (risk !== p.risk_state) await sql`update desk.positions set risk_state = ${risk} where id = ${p.id}`;
  for (const r of reasons) {
    const key = `pos:${p.id}:${r.code}`;
    await sql`insert into desk.position_reviews (position_id, kind, state, reasons, at, dedupe_key) values (${p.id}, ${r.code.split("_")[0]!}, ${risk}, ${sql.json([r.text])}, ${s.now}, ${key}) on conflict do nothing`;
    if (p.kind !== "shadow")
      await alert(
        sql,
        {
          key,
          kind: "position",
          severity: r.urgent ? "urgent" : "notice",
          title: `${m?.instrument.symbol ?? "Position"}: ${r.text}`,
          body: r.text,
          positionId: p.id,
          eventId: p.event_id,
        },
        s.now,
      );
  }
  if (p.kind === "shadow" && !fresh && !m?.halted && p.plan.stop && p.plan.target && (await barEstimate(sql, p, s, k, P))) return;
  if (!exit || p.kind === "manual") return;
  if (!fresh || m!.halted) {
    if (dueLast && p.status !== "exit_pending") await sql`update desk.positions set status = 'exit_pending' where id = ${p.id}`;
    return;
  }
  await closePosition(sql, p.id, exit, bid!, q!.at, P);
}
/** Experiments only. With no usable quote, stored bars after the last quote decide, adverse side first, and the fill is marked as an estimate. */
async function barEstimate(sql: Db, p: Position, s: Snapshot, k: number, P: Params): Promise<boolean> {
  const seen = s.items.get(p.instrument_id)?.quote?.at,
    from = seen && seen > p.entry_at! ? seen : p.entry_at!;
  const bars = await sql<
    { open: number; high: number; low: number; end_at: Date }[]
  >`select open::float, high::float, low::float, end_at from desk.intraday_bars where instrument_id = ${p.instrument_id} and bar_minutes = 15 and end_at > ${new Date(+from + 900_000)} and end_at <= ${s.now} and available_at <= ${s.now} order by end_at limit 400`;
  for (const b of bars) {
    const hit = barExit({ open: b.open * k, high: b.high * k, low: b.low * k }, p.plan.stop, p.plan.target);
    if (hit) return closePosition(sql, p.id, hit.reason, hit.price, b.end_at, P, null, { basis: "bar", ambiguous: hit.ambiguous });
  }
  return false;
}
export async function closePosition(
  sql: Db,
  id: string,
  reason: string,
  bid: number,
  at: Date,
  P: Params,
  note: string | null = null,
  how: { basis: "quote" | "bar"; ambiguous: boolean } = { basis: "quote", ambiguous: false },
): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [p] = await tx<
      { account_id: string; shares: number; entry_price: string; entry_at: Date; fees: string }[]
    >`select account_id, shares, entry_price, entry_at, fees from desk.positions where id = ${id} and kind <> 'manual' and status in ('open','exit_pending') for update`;
    if (!p || at <= p.entry_at) return false;
    const price = slipped("sell", bid, P.slippageBps),
      fees = Number(p.fees) + P.feePerSide;
    const [o] = await tx<
      { id: string }[]
    >`insert into desk.orders (position_id, side, status, reason, created_at, eligible_at, closed_at) values (${id}, 'sell', 'filled', ${reason}, ${at}, ${at}, ${at}) returning id`;
    await tx`insert into desk.fills (order_id, position_id, side, shares, raw_price, price, fee, basis, observed_at, ambiguous) values (${o!.id}, ${id}, 'sell', ${p.shares}, ${bid}, ${price}, ${P.feePerSide}, ${how.basis}, ${at}, ${how.ambiguous})`;
    await tx`update desk.positions set status = 'closed', exit_price = ${price}, exit_at = ${at}, exit_reason = ${reason}, exit_note = ${note}, fees = ${fees}, realized = ${realized(Number(p.entry_price), price, p.shares, fees)}, risk_state = 'hold' where id = ${id}`;
    await tx`update desk.accounts set cash = cash + ${cashFlow("sell", price, p.shares, P.feePerSide)} where id = ${p.account_id}`;
    return true;
  });
}
