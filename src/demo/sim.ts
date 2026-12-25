import { etDate, marketState } from "@/domain/time";
import { paramsSchema } from "@/domain/config";
import { applyBatch, ensureSessions } from "@/engine/apply";
import { runCycle } from "@/engine/cycle";
import { currentConfig } from "@/engine/evaluate";
import { openPaper } from "@/engine/journal";
import { refreshEligibility } from "@/engine/market";
import { ensureAccounts } from "@/engine/shadow";
import { assertMode, type Db } from "@/server/db";
import { demoTalk } from "./talk";
import { companies, dailyBars, directory, FIRST, intradayBars, LAST, quotesAt, SEED, sessions, START, stories, toDocument, WARM_FROM } from "./market";

const MIN = 60_000,
  LEAD = 45_000;
export async function clock(sql: Db) {
  const [c] = await sql<{ now_at: Date; playing: boolean }[]>`select now_at, playing from desk.sim_clock where id = 1`;
  return c ?? null;
}

export async function seedDemo(sql: Db, log: (m: string) => void = () => {}, warmFrom = WARM_FROM) {
  await assertMode(sql, "demo");
  await sql`select desk.reset_demo()`;
  const t0 = sessions[0]!.openAt,
    warm = sessions.find((s) => s.date >= warmFrom)!,
    history = new Date(+warm.openAt - MIN);
  await sql`insert into desk.sources ${sql([
    { id: "sim_issuer", connector: "sim", name: "Issuer newsroom (simulated)", tier: "primary" },
    { id: "sim_wire", connector: "sim", name: "Trade wire (simulated)", tier: "accountable" },
    { id: "sim_social", connector: "sim", name: "Social posts (simulated)", tier: "social" },
  ])}`;
  await sql`insert into desk.connectors (id, coverage) values ('sim', 'All simulated symbols'), ('calendar_events', 'Simulated calendar')`;
  await ensureSessions(sql, START);
  await ensureSessions(sql, t0);
  await applyBatch(sql, { directory: directory(), records: 0, bytes: 0 }, t0);
  const ids = new Map((await sql<{ symbol: string; issuer_id: string }[]>`select symbol, issuer_id from desk.instruments`).map((r) => [r.symbol, r.issuer_id])),
    iss = (i: number) => ids.get(companies[i]!.symbol)!;
  await sql`update desk.issuers s set sector = x.sector, industry = x.sector from jsonb_to_recordset(${sql.json(companies.map((c) => ({ id: iss(c.i), sector: c.sector })))}) as x(id text, sector text) where s.id = x.id`;
  // Simulated figures. A few are left out so the "unavailable" case is visible.
  await sql`update desk.issuers s set market_cap = x.cap, market_cap_as_of = ${etDate(START)} from jsonb_to_recordset(${sql.json(companies.filter((c) => c.i % 9 !== 4).map((c) => ({ id: iss(c.i), cap: Math.round(c.revenue * 4) })))}) as x(id text, cap numeric) where s.id = x.id`;
  await sql`insert into desk.financial_facts ${sql(
    companies.flatMap((c) =>
      [
        ["revenue_ttm", c.revenue],
        ["revenue", c.revenue],
        ["cash", c.revenue * 0.2],
        ["debt", c.revenue * 0.3],
      ].map(([concept, value]) => ({
        issuer_id: iss(c.i),
        concept: concept as string,
        period_start: "2025-07-01",
        period_end: "2026-06-30",
        value: Math.round(value as number),
        unit: "USD",
        form: "10-K",
        accession: `sim-${c.i}`,
        filed_on: "2026-08-01",
        available_at: t0,
      })),
    ),
  )}`;
  await sql`insert into desk.relationships (from_issuer, to_issuer, kind, mechanism, effect, source_url, stated_on, status, reviewed_at, available_at) values
    (${iss(0)}, ${iss(5)}, 'supplier', 'Supplies sensor housings named in the annual report', 'same', 'https://sim.example/filing-5', '2026-03-01', 'verified', ${t0}, ${t0}), (${iss(0)}, ${iss(6)}, 'industry', 'Similar products only', 'unclear', null, null, 'lead', null, ${t0})`;
  await sql`insert into desk.calendar_events ${sql(
    [
      { issuer_id: iss(7), kind: "earnings", title: `${companies[7]!.name} quarterly earnings`, on_date: "2026-09-22", binary_risk: true },
      { issuer_id: iss(8), kind: "milestone", title: `${companies[8]!.name} investor day`, on_date: "2026-09-29", binary_risk: false },
      { issuer_id: iss(23), kind: "regulatory", title: `${companies[23]!.name} agency decision date`, on_date: "2026-10-01", binary_risk: true },
    ].map((c) => ({ ...c, source_url: "https://sim.example/calendar", added_by: "demo", available_at: t0 })),
  )}`;
  log("price history");
  await applyBatch(sql, { bars: dailyBars(FIRST, history), records: 0, bytes: 0 }, history);
  const from = sessions[sessions.indexOf(warm) - 21]!;
  await applyBatch(sql, { bars: intradayBars(from.openAt, history), records: 0, bytes: 0 }, history);
  const cfg = await currentConfig(sql, t0);
  await ensureAccounts(sql, cfg.params);
  await sql`insert into desk.sim_clock (id, now_at, start_at, seed) values (1, ${history}, ${START}, ${SEED})`;
  await sql.unsafe("analyze");
  log("prior simulated period");
  await advanceTo(sql, START, { autoOwner: true });
  await sql`update desk.connectors set next_due = null`;
  await sql`update desk.alerts set acked_at = ${START} where created_at < ${sessions.find((s) => s.date === etDate(START))!.openAt}`;
}
export async function resetDemo(sql: Db) {
  const [r] = await sql<{ ok: boolean }[]>`select desk.restore_demo_base() ok`;
  if (!r!.ok) await seedDemo(sql);
}
/** Moves the clock in order through every bar and story. Nothing past the target is read. */
export async function advanceTo(sql: Db, target: Date, o: { autoOwner?: boolean } = {}) {
  await assertMode(sql, "demo");
  const end = sessions.find((s) => s.date === LAST) ?? sessions.at(-1)!,
    to = target > end.closeAt ? end.closeAt : target,
    c = await clock(sql);
  if (!c) throw new Error("The demo has not been seeded");
  const cfg = await currentConfig(sql, c.now_at),
    ids = new Map((await sql<{ symbol: string; issuer_id: string }[]>`select symbol, issuer_id from desk.instruments`).map((r) => [r.symbol, r.issuer_id]));
  let now = c.now_at;
  const times = new Set<number>([+to]);
  for (const s of sessions)
    if (s.closeAt > now && s.openAt < to) {
      for (let t = +s.openAt + 15 * MIN; t < +s.closeAt; t += 15 * MIN) times.add(t);
      times.add(+s.closeAt);
      for (const x of stories) if (x.at >= s.openAt && x.at < s.closeAt) times.add(+x.at + LEAD);
    }
  const pending = await sql<{ eligible_at: Date }[]>`select eligible_at from desk.orders where status = 'pending' and side = 'buy'`;
  for (const p of pending) times.add(+p.eligible_at + 5_000);
  const queue = [...times].filter((t) => t > +now && t <= +to).sort((a, b) => a - b);
  for (let i = 0; i < queue.length; i++) {
    const t = new Date(queue[i]!),
      prev = now,
      boundary = sessions.some((s) => t > s.openAt && t <= s.closeAt && (+t - +s.openAt) % (15 * MIN) === 0),
      closed = sessions.filter((s) => s.closeAt > prev && s.closeAt <= t);
    await applyBatch(
      sql,
      {
        bars: [...intradayBars(prev, t), ...(closed.length ? dailyBars(closed[0]!.date, t).filter((b) => b.start >= closed[0]!.openAt) : [])],
        quotes: quotesAt(t),
        records: 0,
        bytes: 0,
      },
      t,
    );
    const docs: Record<string, ReturnType<typeof toDocument>[]> = {};
    stories.forEach((x, n) => {
      if (+x.at + LEAD > +prev && +x.at + LEAD <= +t) (docs[x.source] ??= []).push(toDocument(x, n, ids.get(companies[x.company]!.symbol)!));
    });
    if (etDate(t) !== etDate(prev) || +t === +START) await demoTalk(sql, t);
    if (Object.keys(docs).length) await applyBatch(sql, { documents: docs, records: 0, bytes: 0 }, t);
    await sql`update desk.connectors set last_attempt = ${t}, last_success = ${t}, last_observation = ${t}`;
    if (closed.length || !(await sql`select 1 from desk.eligibility limit 1`).length) await refreshEligibility(sql, t, cfg.params, cfg.id);
    const { snapshot: s, evaluated } = await runCycle(sql, t, cfg, { since: prev, shadow: boundary });
    if (o.autoOwner && boundary && etDate(t) < etDate(START) && etDate(t) <= "2026-09-10") {
      const pick = evaluated.find((e) => e.state === "paper_candidate");
      if (pick) await openPaper(sql, pick.eventId, s, cfg);
    }
    if (closed.length) await sql`delete from desk.quotes where at < ${new Date(+t - 5 * 86_400_000)} and at not in (select observed_at from desk.fills)`;
    now = t;
    await sql`update desk.sim_clock set now_at = ${t} where id = 1`;
    // A pending intent created during this run needs its own later observation.
    const extra = await sql<{ eligible_at: Date }[]>`select eligible_at from desk.orders where status = 'pending' and side = 'buy' and eligible_at >= ${t}`;
    for (const x of extra) {
      const at = +x.eligible_at + 5_000;
      if (at <= +to && !queue.includes(at)) {
        queue.push(at);
        queue.sort((a, b) => a - b);
      }
    }
  }
  return now;
}
export async function nextEventAt(sql: Db): Promise<Date> {
  const c = (await clock(sql))!,
    [o] = await sql<{ eligible_at: Date }[]>`select eligible_at from desk.orders where status = 'pending' and side = 'buy' order by eligible_at limit 1`;
  const next = stories.map((x) => +x.at + LEAD).find((t) => t > +c.now_at),
    order = o ? +o.eligible_at + 5_000 : Infinity;
  return new Date(Math.min(next ?? +sessions.at(-1)!.closeAt, order > +c.now_at ? order : Infinity));
}
export async function nextSessionAt(sql: Db): Promise<Date> {
  const c = (await clock(sql))!,
    st = marketState(c.now_at, sessions),
    i = sessions.findIndex((s) => s.date === (st.session ?? st.next)?.date),
    s = sessions[st.session ? i + 1 : i] ?? sessions.at(-1)!;
  return new Date(+s.openAt + 60 * MIN);
}
export { paramsSchema };
