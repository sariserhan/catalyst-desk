import Link from "next/link";
import { Lines, type Series } from "@/components/charts";
import { dateTime, pct, STATE, TIER, usd, words } from "@/components/format";
import { ActionForm } from "@/components/client";
import { Guide, Section } from "@/components/ui";
import { judge, TEST_SESSIONS } from "@/domain/trial";
import { openTest } from "@/server/actions";
import { loadTrials } from "@/server/trials";
import { appNow } from "@/server/queries";
import { bootstrap, drawdown, summarize } from "@/domain/stats";
import { trackRecord } from "@/domain/attention";
import { group, paired, sessionReturns, turnover } from "@/domain/compare";
import { median } from "@/domain/measures";
import { etDate, minutes, sessionFor } from "@/domain/time";
import { POLICIES } from "@/engine/shadow";
import { ready } from "@/server/db";
import { env } from "@/server/env";
const NAME: Record<string, string> = { price_volume: "Price and volume", rumor: "Public rumor", confirmed: "Confirmed news", combined: "Combined rules" };
export default async function Results({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await searchParams,
    ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null),
    from = ok(p.from) ?? "2000-01-01",
    to = ok(p.to) ?? "2100-01-01",
    sql = await ready(),
    mode = env().APP_MODE,
    tests = await loadTrials(sql, await appNow(sql)),
    sealed = tests.find((t) => t.status === "sealed") ?? null,
    // Everything from the start of a running test stays out of every figure on this page.
    limit = sealed?.from ?? new Date("2100-01-01");
  const inRange = (col: ReturnType<typeof sql>) => sql`(${col} at time zone 'America/New_York')::date between ${from} and ${to} and ${col} < ${limit}`;
  const [marks, trades, open, blocked, study, cohorts] = await Promise.all([
    sql<
      { account_id: string; at: Date; equity: number }[]
    >`select distinct on (account_id, date_trunc('hour', at)) account_id, at, equity::float from desk.equity_marks where ${inRange(sql`at`)} order by account_id, date_trunc('hour', at), at desc`,
    sql<
      { account_id: string; realized: number; cost: number; exit_at: Date; entry_at: Date; symbol: string; exit_reason: string; kind: string }[]
    >`select p.account_id, p.realized::float, (p.entry_price * p.shares)::float cost, p.exit_at, p.entry_at, i.symbol, p.exit_reason, p.kind from desk.positions p join desk.instruments i on i.id = p.instrument_id where p.status = 'closed' and p.kind <> 'manual' and ${inRange(sql`p.exit_at`)} order by p.exit_at`,
    sql<
      { account_id: string; n: number }[]
    >`select account_id, count(*)::int n from desk.positions where status in ('open','exit_pending') and kind <> 'manual' group by 1`,
    sql<
      { policy: string; action: string; n: number }[]
    >`select policy, action, count(*)::int n from desk.shadow_observations where ${inRange(sql`at`)} group by 1, 2`,
    sql<
      {
        id: string;
        symbol: string;
        title: string;
        event_id: string;
        decision_state: string;
        reject_reason: string | null;
        family: string;
        relation: string;
        source_tier: string | null;
        status: string;
        decided_at: Date;
        horizons: Record<string, { ret: number | null; spy: number | null; sector?: number | null }>;
        mfe: number | null;
        mae: number | null;
        market: number | null;
        delay: number | null;
      }[]
    >`select o.id, i.symbol, e.title, o.event_id, o.decision_state, o.reject_reason, o.family, o.relation, o.source_tier, o.status, o.decided_at, o.horizons, o.mfe::float, o.mae::float, (select (d.features->>'spy')::float from desk.decisions d where d.event_id = o.event_id and d.decided_at = o.decided_at limit 1) market, extract(epoch from e.first_detected_at - e.first_public_at)::float delay from desk.outcomes o join desk.events e on e.id = o.event_id join desk.instruments i on i.id = o.instrument_id where o.policy is null and e.stage <> 'superseded' and ${inRange(sql`o.decided_at`)} order by o.id desc limit 400`,
    sql`select c.id, c.reason, c.created_at, count(o.id)::int n from desk.configs c left join desk.outcomes o on o.config_id = c.id group by c.id order by c.id desc`,
  ]);
  const [flows, sources, unscored, picks, [withdrawn]] = await Promise.all([
    sql<
      { account_id: string; bought: number; sold: number; delay: number | null; estimates: number }[]
    >`select p.account_id, coalesce(sum(f.shares * f.price) filter (where f.side = 'buy'), 0)::float bought, coalesce(sum(f.shares * f.price) filter (where f.side = 'sell'), 0)::float sold, percentile_cont(0.5) within group (order by extract(epoch from p.entry_at - p.created_at)) filter (where f.side = 'buy')::float delay, count(*) filter (where f.basis = 'bar')::int estimates from desk.positions p join desk.fills f on f.position_id = p.id where ${inRange(sql`f.observed_at`)} group by 1`,
    sql<
      { name: string; tier: string; confirmed: number; denied: number; unresolved: number }[]
    >`select o.name, o.tier, count(distinct e.id) filter (where e.stage = 'confirmed')::int confirmed, count(distinct e.id) filter (where e.stage = 'denied')::int denied, count(distinct e.id) filter (where e.stage not in ('confirmed','denied','superseded'))::int unresolved from desk.claims c join desk.documents x on x.id = c.document_id join desk.sources o on o.id = x.source_id join desk.events e on e.id = c.event_id where c.stage in ('unverified','reported') and ${inRange(sql`c.available_at`)} group by 1, 2 order by count(distinct e.id) desc limit 12`,
    sql<
      { status: string; n: number }[]
    >`select status, count(*)::int n from desk.outcomes where policy is null and not exists (select 1 from desk.events e where e.id = event_id and e.stage = 'superseded') and ${inRange(sql`decided_at`)} group by 1`,
    sql<
      { config: string; at: Date; excess: number | null }[]
    >`select o.config_id::text config, o.decided_at at, (o.horizons->'s3'->>'ret')::float - (o.horizons->'s3'->>'spy')::float excess from desk.outcomes o join desk.events e on e.id = o.event_id where o.policy is null and o.decision_state = 'paper_candidate' and e.stage <> 'superseded'`,
    sql<
      { n: number }[]
    >`select count(*)::int n from desk.outcomes o join desk.events e on e.id = o.event_id where o.policy is null and e.stage = 'superseded' and ${inRange(sql`o.decided_at`)}`,
  ]);
  const series: Series[] = POLICIES.map((k) => ({
      key: k,
      label: NAME[k]!,
      points: marks.filter((m) => m.account_id === `shadow:${k}`).map((m) => ({ t: +m.at, v: m.equity })),
    })),
    dd = series.map((s) => {
      let peak = -Infinity;
      return {
        ...s,
        points: s.points.map((x) => {
          peak = Math.max(peak, x.v);
          return { t: x.t, v: x.v / peak - 1 };
        }),
      };
    });
  const count = (k: string, a: string) => blocked.find((b) => b.policy === k && b.action === a)?.n ?? 0,
    stats = [...POLICIES.map((k) => `shadow:${k}`), "owner"].map((a) => {
      const t = trades.filter((x) => x.account_id === a).map((x) => ({ realized: x.realized, cost: x.cost, session: etDate(x.exit_at) })),
        k = a.replace("shadow:", "");
      return {
        a,
        k,
        name: a === "owner" ? "Your paper trades" : NAME[k]!,
        ...summarize(t),
        band: bootstrap(t.map((x) => ({ value: x.realized, group: x.session }))),
        dd: drawdown(marks.filter((m) => m.account_id === a).map((m) => m.equity)),
        open: open.find((o) => o.account_id === a)?.n ?? 0,
      };
    });
  const measured = study.map((x) => ({ ...x, ret: x.horizons.s3?.ret ?? null, spy: x.horizons.s3?.spy ?? null, sector: x.horizons.s3?.sector ?? null }));
  const timing = (d: Date) => {
    const ses = sessionFor(etDate(d));
    if (!ses || d < ses.openAt || d >= ses.closeAt) return "Market closed";
    const a = minutes(ses.openAt, d),
      b = minutes(d, ses.closeAt);
    return a < 60 ? "First hour" : b <= 60 ? "Last hour" : "Midday";
  };
  const segments = [
    ["By event", group(measured, (x) => words(x.family))],
    ["By first source", group(measured, (x) => TIER[x.source_tier ?? ""] ?? "Derived lead")],
    ["By decision", group(measured, (x) => STATE[x.decision_state]?.label ?? x.decision_state)],
    ["By time of day", group(measured, (x) => timing(x.decided_at))],
    ["By market that day", group(measured, (x) => (x.market === null ? "Unknown" : x.market > 0 ? "SPY up" : "SPY down or flat"))],
    ["Direct or related", group(measured, (x) => (x.relation === "direct" ? "Direct" : "Related company"))],
  ] as const;
  const returnsOf = (a: string) => sessionReturns(marks.filter((m) => m.account_id === a).map((m) => ({ session: etDate(m.at), equity: m.equity }))),
    base = returnsOf("shadow:combined"),
    pairs = POLICIES.filter((k) => k !== "combined").map((k) => ({ k, ...paired(base, returnsOf(`shadow:${k}`)) }));
  const wait = (x: number | null | undefined) =>
      x === null || x === undefined ? "–" : x < 90 ? `${Math.round(x)}s` : x < 5400 ? `${Math.round(x / 60)}m` : `${(x / 3600).toFixed(1)}h`,
    alertDelay = median(study.flatMap((x) => (x.delay !== null && x.delay >= 0 ? [x.delay] : []))),
    left = (k: string) => unscored.find((u) => u.status === k)?.n ?? 0;
  const missed = study
      .filter((s) => s.decision_state !== "paper_candidate" && (s.horizons.s5?.ret ?? s.horizons.s3?.ret ?? null) !== null)
      .map((s) => ({ s, ret: s.horizons.s5?.ret ?? s.horizons.s3!.ret! }))
      .sort((a, b) => b.ret - a.ret),
    r = (s: (typeof study)[number], h: string) => (s.horizons[h]?.ret == null ? (s.horizons[h] ? "Missing" : "Pending") : pct(s.horizons[h]!.ret)),
    dates = p.from || p.to ? "" : " (all dates)";
  return (
    <div className="space-y-8">
      <div>
        <h1>Results</h1>
        <p className="mt-1 max-w-prose">
          Does any of this work? The app quietly practises with pretend money, using four different methods, so you can see which one does better before
          trusting it.
        </p>
        <p className="mt-1 max-w-prose text-soft">
          {mode === "demo"
            ? "Simulated prior period. These numbers come from generated prices and say nothing about real markets."
            : "Forward results only. Imports and demo data are never included."}
        </p>
        {sealed && (
          <div className="mt-3 max-w-prose border-l-2 border-open pl-3 text-sm">
            <p>
              Version {sealed.id} of your rules is being tested on sessions it has never seen. Results since {dateTime(sealed.from)} are sealed until{" "}
              {dateTime(sealed.opensAt)}, so early luck cannot change your mind.
            </p>
            <ActionForm action={openTest} className="mt-2">
              <button className="btn" name="id" value={sealed.id}>
                Open now and void the test
              </button>
            </ActionForm>
          </div>
        )}
        <form className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm">
            From
            <input type="date" name="from" defaultValue={p.from} className="field" />
          </label>
          <label className="text-sm">
            To
            <input type="date" name="to" defaultValue={p.to} className="field" />
          </label>
          <button className="btn">Apply</button>
        </form>
        <p className="mt-3 text-sm">
          <Link className="link" href="/results/replay">
            Replay a past moment
          </Link>
        </p>
        <p className="mt-1 text-sm">
          Export:{" "}
          {["trades", "outcomes", "decisions"].map((k, i) => (
            <span key={k}>
              {i ? ", " : ""}
              {k}{" "}
              <a className="link" href={`/api/export/${k}`}>
                CSV
              </a>{" "}
              <a className="link" href={`/api/export/${k}?format=json`}>
                JSON
              </a>
            </span>
          ))}
        </p>
      </div>
      {!marks.length && !study.length ? (
        <p>Nothing has been measured yet. Results build up on their own once live prices are connected, even if you never open a trade.</p>
      ) : (
        <>
          <Section
            title="Four policies compared"
            about="Four ways of choosing stocks, each starting with a pretend $10,000. If the combined rules do not beat the simple ones, the extra work is not worth it."
            aside={`Same universe, sizing and clock${dates}`}
          >
            <Guide
              items={[
                ["Net result", "Total pretend profit or loss after costs."],
                ["Average trade", "What one trade made or lost on average. Above zero is what you want."],
                ["Likely range", "Where the true average probably lies. If it includes zero, the result could be pure luck."],
                ["Win rate", "Trades that made money. A high number means nothing if the losses are much bigger than the wins."],
                ["Worst drawdown", "The deepest fall from a high point. Ask yourself if you could have sat through it."],
                ["Turnover", "How many times the money was traded. More trading means more costs."],
                ["Entry delay", "How long after the news the trade began."],
                ["Blocked / busy", "Ideas skipped because a rule said no, or because money was already in another stock."],
                ["What to look for first", "The number of closed trades. Under 30, ignore everything else."],
              ]}
            />
            <div className="scroll mt-3" tabIndex={0}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Policy</th>
                    <th>Closed</th>
                    <th>Open</th>
                    <th>Net result</th>
                    <th>Average trade</th>
                    <th>Likely range</th>
                    <th>Win rate</th>
                    <th>Median return</th>
                    <th>Average win / loss</th>
                    <th>Worst drawdown</th>
                    <th>Turnover</th>
                    <th>Entry delay</th>
                    <th>Blocked / busy</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.map((s) => (
                    <tr key={s.a}>
                      <td className="font-medium whitespace-nowrap">{s.name}</td>
                      <td>{s.n}</td>
                      <td>{s.open}</td>
                      <td className="whitespace-nowrap">{usd(s.total)}</td>
                      <td>{s.expectancy === null ? "–" : usd(s.expectancy)}</td>
                      <td>{s.band ? `${usd(s.band.low)} to ${usd(s.band.high)}` : "Too few trades"}</td>
                      <td>{s.winRate === null ? "–" : `${Math.round(s.winRate * 100)}%`}</td>
                      <td>{s.medianReturn === null ? "–" : pct(s.medianReturn)}</td>
                      <td>
                        {s.avgWin === null ? "–" : usd(s.avgWin)} / {s.avgLoss === null ? "–" : usd(s.avgLoss)}
                      </td>
                      <td>{pct(s.dd)}</td>
                      <td>
                        {((f) => {
                          const t = f
                            ? turnover(
                                f.bought,
                                f.sold,
                                marks.filter((m) => m.account_id === s.a).map((m) => m.equity),
                              )
                            : null;
                          return t === null ? "–" : `${t.toFixed(2)}×`;
                        })(flows.find((x) => x.account_id === s.a))}
                      </td>
                      <td>{wait(flows.find((x) => x.account_id === s.a)?.delay)}</td>
                      <td>{s.a === "owner" ? "–" : `${count(s.k, "blocked")} / ${count(s.k, "occupied")}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {stats.some((s) => s.n < 30) && (
              <p className="mt-2 text-sm text-open">Inconclusive. Fewer than 30 closed trades per policy cannot separate skill from luck.</p>
            )}
            <h3 className="mt-5">Combined rules against each policy, same sessions</h3>
            <div className="scroll" tabIndex={0}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Against</th>
                    <th>Shared sessions</th>
                    <th>Average difference per session</th>
                    <th>Likely range</th>
                  </tr>
                </thead>
                <tbody>
                  {pairs.map((x) => (
                    <tr key={x.k}>
                      <td>{NAME[x.k]}</td>
                      <td>{x.n}</td>
                      <td>{x.mean === null ? "–" : pct(x.mean, 3)}</td>
                      <td>{x.band ? `${pct(x.band.low, 3)} to ${pct(x.band.high, 3)}` : "Too few sessions"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {flows.some((x) => x.estimates) && (
              <p className="mt-2 text-sm text-soft">
                {flows.reduce((a, x) => a + x.estimates, 0)} experimental exits were estimated from 15-minute bars because no quote was available. When a bar
                touched both prices, the loss was assumed.
              </p>
            )}
          </Section>
          <div className="grid gap-8 lg:grid-cols-2">
            <Lines title="Equity by policy, $10,000 start" unit="usd" series={series} half />
            <Lines title="Drawdown from each policy's peak" unit="pct" series={dd} half />
          </div>
          <Guide
            title="How to read these two charts"
            items={[
              ["Equity (first chart)", "How much money each method has now. Rising is good, and steady is better than jumpy."],
              ["Drawdown (second chart)", "How far each method is below its own best day. A line at 0% is at its best. A deep dip is a painful stretch."],
            ]}
          />
          <Section
            title="What happened after each event"
            aside={`${study.length} events, ${left("complete")} complete, ${left("missing")} with missing prices, ${left("unscorable")} unscorable`}
          >
            <p className="mb-2 max-w-prose text-sm text-soft">
              How the stock moved in the three trading days after the app decided. “vs SPY” takes away what the whole market did, so it is the fairest column:
              above zero means the news helped. Measured from the first price after the decision. Rejected ideas are included. This is not trading profit. News
              reached the desk a median {alertDelay === null ? "unknown time" : wait(alertDelay)} after publication.
              {withdrawn!.n > 0 && ` ${withdrawn!.n} left out because the event turned out to be misread or a duplicate.`}
            </p>
            <div className="grid gap-6 md:grid-cols-2">
              {segments.map(([t, g]) => (
                <div key={t} className="scroll" tabIndex={0}>
                  <h3>{t}</h3>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>
                          <span className="sr-only">{t}</span>
                        </th>
                        <th>Scored</th>
                        <th>Average</th>
                        <th>vs SPY</th>
                        <th>vs sector</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.map((x) => (
                        <tr key={x.k}>
                          <td>{x.k}</td>
                          <td>
                            {x.scored} of {x.n}
                          </td>
                          <td>{x.ret === null ? "–" : pct(x.ret)}</td>
                          <td>{x.spy === null ? "–" : pct(x.spy)}</td>
                          <td>{x.sector === null ? "–" : pct(x.sector)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </Section>
          <Section
            title="Were early sources right?"
            about="Which rumor sources turned out to be true. A source with many denied stories deserves less of your attention."
          >
            {sources.length ? (
              <div className="scroll" tabIndex={0}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Later confirmed</th>
                      <th>Denied</th>
                      <th>Unresolved</th>
                      <th>Record</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sources.map((x) => (
                      <tr key={x.name}>
                        <td>{x.name}</td>
                        <td>{x.confirmed}</td>
                        <td>{x.denied}</td>
                        <td>{x.unresolved}</td>
                        <td>{trackRecord(x).label}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-soft">No unconfirmed claims recorded yet.</p>
            )}
          </Section>
          {(
            [
              [
                "Rejected ideas that rose most",
                missed
                  .filter((x) => x.ret > 0)
                  .slice(0, 8)
                  .map((x) => x.s),
              ],
              [
                "Rejected ideas that fell most",
                missed
                  .filter((x) => x.ret <= 0)
                  .reverse()
                  .slice(0, 8)
                  .map((x) => x.s),
              ],
            ] as const
          ).map(([t, xs]) => (
            <Section
              key={t}
              title={t}
              about={
                t.endsWith("rose most")
                  ? "A check on the rules themselves. If rejected ideas keep rising, the rules may be too strict. A few big risers are normal."
                  : "Losses the rules helped you avoid. The more there are here, the better the rules are doing their job."
              }
            >
              {!xs.length ? (
                <p className="text-sm text-soft">None measured yet.</p>
              ) : (
                <div className="scroll" tabIndex={0}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Event</th>
                        <th>Why rejected</th>
                        <th>1 hour</th>
                        <th>1 session</th>
                        <th>3</th>
                        <th>5</th>
                        <th>10</th>
                        <th>Best / worst</th>
                      </tr>
                    </thead>
                    <tbody>
                      {xs.map((s) => (
                        <tr key={s.id}>
                          <td className="min-w-56">
                            <a className="link" href={`/event/${s.event_id}`}>
                              {s.symbol}: {s.title}
                            </a>
                            <span className="block text-soft">{dateTime(s.decided_at)}</span>
                          </td>
                          <td className="min-w-40">{s.reject_reason}</td>
                          {["1h", "s1", "s3", "s5", "s10"].map((h) => (
                            <td key={h}>{r(s, h)}</td>
                          ))}
                          <td className="whitespace-nowrap">
                            {pct(s.mfe)} / {pct(s.mae)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          ))}
          <Section title="Closed trades" about="Every finished practice trade, newest first." aside={`${trades.length}`}>
            <div className="scroll max-h-96 overflow-y-auto" tabIndex={0} role="region" aria-label="Closed trades table">
              <table className="table">
                <thead>
                  <tr>
                    <th>Policy</th>
                    <th>Symbol</th>
                    <th>Entered</th>
                    <th>Exited</th>
                    <th>Exit</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {[...trades].reverse().map((t, i) => (
                    <tr key={i}>
                      <td>{t.account_id === "owner" ? "You" : NAME[t.account_id.replace("shadow:", "")]}</td>
                      <td>{t.symbol}</td>
                      <td className="whitespace-nowrap">{dateTime(t.entry_at)}</td>
                      <td className="whitespace-nowrap">{dateTime(t.exit_at)}</td>
                      <td>{words(t.exit_reason)}</td>
                      <td>{usd(t.realized)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </>
      )}
      {tests.length > 0 && (
        <Section
          title="Tests of rule changes"
          about="When you change the rules, the new version must prove itself on days it has never seen."
          aside={`${TEST_SESSIONS} unseen sessions each`}
        >
          <p className="mb-2 max-w-prose text-sm text-soft">Return beyond SPY after three sessions, for the ideas each version let through.</p>
          <div className="scroll" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Test period</th>
                  <th>Ideas</th>
                  <th>This version</th>
                  <th>Version before</th>
                  <th>Verdict</th>
                </tr>
              </thead>
              <tbody>
                {[...tests].reverse().map((t) => {
                  const j = judge(t, picks),
                    show = (x: typeof j.now) => (x.mean === null ? "–" : `${pct(x.mean)}${x.band ? ` (${pct(x.band.low)} to ${pct(x.band.high)})` : ""}`),
                    hide = t.status === "sealed";
                  return (
                    <tr key={t.id}>
                      <td>{t.id}</td>
                      <td className="whitespace-nowrap">
                        {dateTime(t.from)} to {dateTime(t.to)}
                      </td>
                      <td>{hide ? "Sealed" : `${j.now.n} against ${j.before.n}`}</td>
                      <td>{hide ? "Sealed" : show(j.now)}</td>
                      <td>{hide ? "Sealed" : show(j.before)}</td>
                      <td className="min-w-48">{t.status === "opened" ? "Opened early, so it does not count" : j.verdict}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      <Section title="Settings versions" about="Each time the rules changed, and how many stories were judged by them.">
        <ul className="space-y-1 text-sm">
          {cohorts.map((c) => (
            <li key={c.id}>
              Version {c.id}, {dateTime(c.created_at)}: {c.reason}. {c.n} events measured.
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
