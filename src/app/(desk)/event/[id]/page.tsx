import { notFound } from "next/navigation";
import { ActionForm } from "@/components/client";
import { Lead, PaperPreview, Scores, Watch } from "@/components/card";
import { LocalAnalysis } from "@/components/analysis";
import { Lines, PriceChart } from "@/components/charts";
import { OutlookChart } from "@/components/outlook";
import { big, dateTime, pct, plainDay, TIER, time, usd, words } from "@/components/format";
import { Facts, Out, Section, StageTag, StateTag, Tag } from "@/components/ui";
import { annotate, correctCompany, refreshEvent, relationship } from "@/server/actions";
import type { Outlook } from "@/domain/outlook";
import { ready } from "@/server/db";
import { env } from "@/server/env";
import { modelReady } from "@/server/local-model";
import { ahead, appNow, card, chart, eventDetail, fit, position, response } from "@/server/queries";
function outlookFacts(o: Outlook, symbol: string): [string, string][] {
  const end = o.steps.at(-1)!,
    { in80, periods } = o.tested;
  return [
    [`Close on ${plainDay(end.date)}`, `${usd(end.low80)} to ${usd(end.high80)} (80%), ${usd(end.low50)} to ${usd(end.high50)} (50%)`],
    [
      "Confidence in the range",
      `80% by design. It held in ${in80} of ${periods} earlier five-session periods for ${symbol} (${Math.round((100 * in80) / periods)}%), which overlap`,
    ],
    ["Confidence in direction", "None. In our tests, recent moves did no better than a coin flip at telling up from down"],
    ["Based on", `Closing prices up to ${plainDay(o.from.date)}. It does not read the news above`],
  ];
}
export default async function Event({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,18}$/.test(id)) notFound();
  const sql = await ready(),
    now = await appNow(sql),
    c = await card(sql, now, id);
  if (!c) notFound();
  const model = modelReady(env()) ? env().OLLAMA_MODEL! : null;
  const since = c.first_public_at ?? c.first_detected_at,
    range = (x: number) => `${(x * 100).toFixed(1)}%`;
  const [d, points, held, moves, suits, range5] = await Promise.all([
      eventDetail(sql, now, c, model),
      chart(sql, c.instrument_id, now, since),
      position(sql),
      response(sql, c, now, since),
      fit(sql, c.issuer_id, c.instrument_id, now),
      ahead(sql, c.instrument_id, now),
    ]),
    roots = new Set(d.evidence.filter((e) => e.independence === "root").map((e) => e.origin)).size,
    q = encodeURIComponent;
  const last = (k: number) => moves[k]?.points.at(-1)?.v ?? null,
    beyond = (k: number) => (last(0) === null || last(k) === null ? "unavailable" : pct(last(0)! - last(k)!)),
    sector = moves.findIndex((m, i) => i > 0 && m.key !== "SPY"),
    spy = moves.findIndex((m) => m.key === "SPY"),
    quotes = d.attention
      .flatMap((a) =>
        ((a.extracts ?? []) as { text: string; where: string; at: string | null; votes: number | null }[]).map((x) => ({ ...x, source: a.source })),
      )
      .slice(0, 6);
  const links: [string, string][] = [
    ["X", `https://x.com/search?q=${q(`$${c.symbol}`)}&f=live`],
    ["Reddit", `https://www.reddit.com/search/?q=${q(c.issuer)}&sort=new`],
    ["X, this story", `https://x.com/search?q=${q(`${c.issuer} ${c.family}`)}&f=live`],
  ];
  return (
    <div className="space-y-8">
      <Lead c={c}>
        <div className="mt-4 flex flex-wrap items-start gap-2">
          <Watch c={c} />
          <ActionForm action={refreshEvent} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="event" value={c.event_id} />
            <button className="btn">Refresh prices</button>
          </ActionForm>
        </div>
        {!held && (
          <div className="mt-3">
            <PaperPreview c={c} now={now} />
          </div>
        )}
      </Lead>
      {model && <LocalAnalysis written={d.written} docs={d.standing} event={String(c.event_id)} />}
      <Section title="Evidence" aside={`${d.evidence.length} documents, ${roots} independent root${roots === 1 ? "" : "s"}`}>
        <ol className="space-y-4">
          {d.evidence.map((e, i) => (
            <li key={i} className="text-sm">
              <p className="font-medium">
                <Out href={e.url}>{e.title}</Out>
              </p>
              {e.excerpt && <p className="mt-0.5 max-w-prose">{e.excerpt}</p>}
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-soft">
                {e.stance === "contradicts" ? <Tag tone="bad">Contradicts</Tag> : <StageTag stage={e.stage} />}
                <span>
                  {e.source}, {TIER[e.tier]?.toLowerCase()}
                </span>
                <span>
                  Published{" "}
                  {e.published_at ? dateTime(e.published_at) : e.published_date ? `${plainDay(e.published_date)}, time unknown` : "at an unknown time"}
                </span>
                <span>Seen {dateTime(e.first_observed_at)}</span>
                {e.independence === "repeat" && <span>Repeat of an earlier source</span>}
                {e.independence === "unknown" && <span>Independence unknown</span>}
                {e.revision > 1 && <span>Revision {e.revision}</span>}
              </p>
              {e.facts?.amount ? (
                <p className="text-soft">
                  {usd(e.facts.amount, 0)}:{" "}
                  {e.facts.amountKind === "ceiling"
                    ? "a maximum, not guaranteed revenue"
                    : e.facts.amountKind === "committed"
                      ? "stated as committed"
                      : "commitment unknown"}
                </p>
              ) : null}
              <details className="mt-1 text-soft">
                <summary>Wrong company?</summary>
                <ActionForm action={correctCompany} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="document" value={e.id} />
                  <input type="hidden" name="event" value={c.event_id} />
                  <input type="hidden" name="from" value={c.issuer_id} />
                  <label>
                    Correct ticker
                    <input name="symbol" required maxLength={10} className="field" />
                  </label>
                  <button className="btn">Move document</button>
                </ActionForm>
              </details>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-sm">
          Look for more:{" "}
          {links.map(([l, h], i) => (
            <span key={l}>
              {i ? ", " : ""}
              <Out href={h}>{l}</Out>
            </span>
          ))}
          .{" "}
          <a className="link" href={`/search?add=${c.symbol}#add`}>
            Add a link you found
          </a>
        </p>
      </Section>
      <Section title="Price since the release">
        <PriceChart
          title={`${c.symbol}, 15-minute closes`}
          points={points}
          baseline={c.inputs.baseline?.price ?? null}
          marks={[
            ...(c.first_public_at ? [{ t: +c.first_public_at, label: "Published", tone: "open" as const }] : []),
            { t: +c.first_detected_at, label: "First seen", tone: "good" as const },
          ]}
        />
        {moves.length > 0 ? (
          <div className="mt-6">
            <Lines title={`Change since ${c.first_public_at ? "the release" : "it was first seen"}, against the market`} unit="pct" series={moves} />
            {moves.length < 3 && (
              <p className="mt-1 text-sm text-soft">
                {c.sector
                  ? "Some benchmark prices are missing, so those lines are left out."
                  : "This company's sector is not known yet, so only SPY is compared."}
              </p>
            )}
          </div>
        ) : null}
        <div className="mt-3">
          <Facts
            items={[
              ["Beyond SPY / sector", `${beyond(spy)} / ${beyond(sector)} since the same moment`],
              ["Baseline", c.inputs.baseline ? `${usd(c.inputs.baseline.price)}, ${c.inputs.baseline.label}` : "Unavailable"],
              ["Extension", c.features.extension === null ? "Unavailable" : `${c.features.extension.toFixed(2)}× a typical day's range`],
              ["SPY / sector today", `${pct(c.features.spy)} / ${pct(c.features.sector)}`],
              [
                "Market value",
                suits.marketCap === null
                  ? "Unavailable"
                  : `$${big(suits.marketCap)}, ${plainDay(suits.asOf!)}${suits.capOk ? "" : ". Smaller than the $2B the watchlist prefers"}`,
              ],
              [
                "Typical daily range",
                suits.range === null ? "Unavailable" : `${range(suits.range)}${suits.rangeOk ? "" : ". Outside the 1.5% to 6% the watchlist prefers"}`,
              ],
              ["Volume through", c.inputs.volumeCutoff ? time(c.inputs.volumeCutoff) : "Unavailable"],
            ]}
          />
        </div>
      </Section>
      <Section title="Past month and next five sessions" aside="The range is hypothetical">
        {range5 ? (
          <>
            <OutlookChart symbol={c.symbol} past={range5.past} o={range5.o} />
            <div className="mt-3">
              <Facts
                items={[
                  [
                    "Previous session",
                    `${plainDay(range5.past.at(-1)!.date)}: opened ${usd(range5.past.at(-1)!.open)}, closed ${usd(range5.past.at(-1)!.close)}, ${pct(range5.past.at(-1)!.close / range5.before - 1)} from the close before`,
                  ],
                  ...(range5.o ? outlookFacts(range5.o, c.symbol) : []),
                ]}
              />
            </div>
            {!range5.o && <p className="mt-2 text-sm text-soft">The range for the next sessions needs 60 sessions of prices.</p>}
            {range5.o && d.calendar.some((x) => x.binary_risk && x.on_date <= range5.o!.steps.at(-1)!.date) && (
              <p className="mt-2 max-w-prose text-sm">A scheduled event falls inside these sessions, so the real move could be much larger than this range.</p>
            )}
            {range5.o && c.family === "merger" && (
              <p className="mt-2 max-w-prose text-sm">If this company is being bought, an agreed price can hold the stock far tighter than this range.</p>
            )}
          </>
        ) : (
          <p className="text-sm text-soft">No daily prices up to the latest close, or a split is unresolved.</p>
        )}
      </Section>
      <Section title="Scores">
        <Scores c={c} />
      </Section>
      <div className="grid gap-8 md:grid-cols-2">
        <Section title="Past decisions">
          <ol className="space-y-2 text-sm">
            {d.history.map((h) => (
              <li key={h.id}>
                <StateTag state={h.state} />{" "}
                <span className="text-soft">
                  {dateTime(h.decided_at)}, scores {h.cs} and {h.os}
                </span>
                {h.why && <span className="block">{h.why}</span>}
              </li>
            ))}
          </ol>
        </Section>
        <Section title="Claim history">
          <ol className="space-y-2 text-sm">
            {d.transitions.map((t, i) => (
              <li key={i}>
                <StageTag stage={t.to_stage} />{" "}
                <span className="text-soft">
                  {dateTime(t.at)}, {t.cause}
                </span>
              </li>
            ))}
          </ol>
        </Section>
        <Section title="Related companies">
          {d.related.length ? (
            <ul className="space-y-3 text-sm">
              {d.related.map((r) => (
                <li key={r.id}>
                  <span className="font-medium">
                    {r.symbol} {r.name}
                  </span>
                  , {r.kind} {r.status === "verified" ? <Tag tone="good">Verified</Tag> : <Tag tone="open">{words(r.status)}</Tag>}
                  <span className="block">
                    <Out href={r.source_url}>{r.mechanism}</Out>
                    {r.stated_on ? `, ${plainDay(r.stated_on)}` : ""}
                  </span>
                  <ActionForm action={relationship} className="mt-1 flex flex-wrap items-center gap-2">
                    <input type="hidden" name="id" value={r.id} />
                    <label className="sr-only" htmlFor={`rel${r.id}`}>
                      Review status for {r.name}
                    </label>
                    <select id={`rel${r.id}`} name="status" className="field w-32" defaultValue={r.status === "lead" ? "verified" : r.status}>
                      {["verified", "disputed", "stale", "rejected"].map((x) => (
                        <option key={x} value={x}>
                          {words(x)}
                        </option>
                      ))}
                    </select>
                    <button className="btn">Save</button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">No sourced relationships recorded.</p>
          )}
        </Section>
        <Section title="Next 30 days">
          {d.calendar.length ? (
            <ul className="space-y-1 text-sm">
              {d.calendar.map((x, i) => (
                <li key={i}>
                  <Out href={x.source_url}>{x.title}</Out>, {plainDay(x.on_date)}
                  {x.projected ? " (projected)" : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">Nothing recorded. Coverage may be incomplete.</p>
          )}
        </Section>
      </div>
      <Section title="From filings">
        {d.facts.length ? (
          <div className="scroll" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th>Measure</th>
                  <th>Value</th>
                  <th>Period</th>
                  <th>Filed</th>
                </tr>
              </thead>
              <tbody>
                {d.facts.map((f, i) => (
                  <tr key={i}>
                    <td>{words(f.concept)}</td>
                    <td>
                      {f.unit === "USD" ? "$" : ""}
                      {big(f.value)}
                    </td>
                    <td>
                      {f.period_start ? `${plainDay(f.period_start)} to ` : ""}
                      {plainDay(f.period_end)}
                    </td>
                    <td>
                      {f.form}, {plainDay(f.filed_on)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-soft">No filing data for this company yet.</p>
        )}
        {d.attention.length ? (
          <p className="mt-3 text-sm text-soft">
            Attention:{" "}
            {d.attention
              .map((a) => `${a.source} ${a.mentions ?? "?"} mentions${a.prior_mentions !== null ? ` (${a.prior_mentions} a day earlier)` : ""}`)
              .slice(0, 2)
              .join("; ")}
            . {quotes.length ? "Counts do not affect the scores." : "Counts only; no posts were read."}
          </p>
        ) : null}
      </Section>
      {quotes.length + d.discussion.length > 0 && (
        <Section title="What people are saying" aside="For reading only. Never counted as evidence">
          <ul className="space-y-3 text-sm">
            {quotes.map((x, i) => (
              <li key={`q${i}`}>
                <p className="max-w-prose">{x.text}</p>
                <p className="text-soft">
                  {x.where}, through {x.source}
                  {x.at ? `, ${dateTime(x.at)}` : ""}
                  {x.votes !== null ? `, ${x.votes} votes` : ""}
                </p>
              </li>
            ))}
            {d.discussion.map((x, i) => (
              <li key={`d${i}`}>
                <p className="max-w-prose">{x.excerpt}</p>
                <p className="text-soft">
                  <Out href={x.url}>{x.title}</Out>, Hacker News, {dateTime(x.published_at)}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Your notes">
        {d.notes.length > 0 && (
          <ul className="mb-4 space-y-2 text-sm">
            {d.notes.map((n, i) => (
              <li key={i}>
                <strong className="font-medium">{words(n.kind)}</strong> <span className="text-soft">{dateTime(n.at)}</span>
                <span className="block whitespace-pre-wrap">{n.body}</span>
                {n.url && <Out href={n.url}>{n.url}</Out>}
              </li>
            ))}
          </ul>
        )}
        <ActionForm action={annotate} className="grid max-w-xl gap-2">
          <input type="hidden" name="event" value={c.event_id} />
          <label className="text-sm">
            Type
            <select name="kind" className="field">
              <option value="note">Note</option>
              <option value="challenge">Challenge this claim</option>
              <option value="link">Link</option>
              <option value="revisit">Revisit this idea</option>
            </select>
          </label>
          <label className="text-sm">
            Text
            <textarea name="body" required rows={2} className="field" />
          </label>
          <label className="text-sm">
            Link (optional)
            <input name="url" type="url" className="field" />
          </label>
          <button className="btn justify-self-start">Save note</button>
        </ActionForm>
      </Section>
      <p className="text-sm text-soft">
        Decision {c.id}, {dateTime(c.decided_at)}. Rules {c.formula_version}, settings version {c.config_id}. The wording above the evidence is rules-based.
      </p>
    </div>
  );
}
