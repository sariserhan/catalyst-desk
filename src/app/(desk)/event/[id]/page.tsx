import { notFound } from "next/navigation";
import { ActionForm } from "@/components/client";
import { Lead, PaperPreview, Scores, Watch } from "@/components/card";
import { LocalAnalysis } from "@/components/analysis";
import { Lines, PriceChart } from "@/components/charts";
import { Forecast, reactionDay } from "@/components/forecast";
import { big, dateTime, pct, plainDay, TIER, time, usd, words } from "@/components/format";
import { Facts, Guide, Out, Section, StageTag, StateTag, Tag } from "@/components/ui";
import { annotate, correctCompany, refreshEvent, relationship } from "@/server/actions";
import { ready } from "@/server/db";
import { env } from "@/server/env";
import { modelReady } from "@/server/local-model";
import { ahead, appNow, card, chart, eventDetail, fit, position, response } from "@/server/queries";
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
  const [d, points, held, moves, suits, daily] = await Promise.all([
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
      <nav aria-label="On this page" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {[
          ["chart", "Chart and guess"],
          ["evidence", "Is the news real?"],
          ["reaction", "How the price reacted"],
          ["scores", "Scores"],
          ["more", "History and details"],
          ["notes", "Your notes"],
        ].map(([k, l]) => (
          <a key={k} className="link" href={`#${k}`}>
            {l}
          </a>
        ))}
      </nav>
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
      <Section title="The price, and a guess at the next five days" id="chart">
        <Forecast
          symbol={c.symbol}
          data={daily}
          news={reactionDay(since)}
          scheduled={!!daily?.o && d.calendar.some((x) => x.binary_risk && x.on_date <= daily.o!.steps.at(-1)!.date)}
          merger={c.family === "merger"}
        />
      </Section>
      {model && <LocalAnalysis written={d.written} docs={d.standing} event={String(c.event_id)} />}
      <Section
        title="Evidence"
        id="evidence"
        about="Where this story comes from. The company itself or a government filing is strongest. A social post alone proves nothing. Independent root means a source that did not just copy another one."
        aside={`${d.evidence.length} documents, ${roots} independent root${roots === 1 ? "" : "s"}`}
      >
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
      <Section
        title="Price since the release"
        id="reaction"
        about="A close-up of the hours around the news. It shows whether the news moved the price, or the whole market was moving anyway."
      >
        <PriceChart
          title={`${c.symbol}, 15-minute closes`}
          points={points}
          baseline={c.inputs.baseline?.price ?? null}
          marks={[
            ...(c.first_public_at ? [{ t: +c.first_public_at, label: "Published", tone: "open" as const }] : []),
            { t: +c.first_detected_at, label: "First seen", tone: "good" as const },
          ]}
        />
        {points.length > 1 && (
          <div className="mt-3">
            <Guide
              items={[
                ["The dark line", "The price every 15 minutes. Nights and weekends are left out."],
                ["The dashed line", "The price just before the news. Above it means the stock gained since then."],
                ["Published and First seen", "When the news came out, and when this app noticed it."],
                ["What to look for", "A quick rise that holds is a good sign. A spike that drops back to the dashed line means the market shrugged it off."],
              ]}
            />
          </div>
        )}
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
        {moves.length > 0 && (
          <div className="mt-3">
            <Guide
              items={[
                ["All lines start at 0%", "Each line shows how much that thing went up or down from the same moment."],
                ["SPY", "The whole US market. The other line is the company's own industry."],
                [
                  "What to look for",
                  "The stock's line pulling away from the others means the news did it. If all lines move together, it was just a market day.",
                ],
              ]}
            />
          </div>
        )}
        <div className="mt-4">
          <Facts
            items={[
              ["Better than SPY / its industry", `${beyond(spy)} / ${beyond(sector)} since the same moment`],
              ["Price before the news", c.inputs.baseline ? `${usd(c.inputs.baseline.price)}, ${c.inputs.baseline.label}` : "Unavailable"],
              ["How far it already moved", c.features.extension === null ? "Unavailable" : `${c.features.extension.toFixed(2)}× a typical day's range`],
              ["Market / industry today", `${pct(c.features.spy)} / ${pct(c.features.sector)}`],
              [
                "Whole company is worth",
                suits.marketCap === null
                  ? "Unavailable"
                  : `$${big(suits.marketCap)}, ${plainDay(suits.asOf!)}${suits.capOk ? "" : ". Smaller than the $2B the watchlist prefers"}`,
              ],
              [
                "Usual move in a day",
                suits.range === null ? "Unavailable" : `${range(suits.range)}${suits.rangeOk ? "" : ". Outside the 1.5% to 6% the watchlist prefers"}`,
              ],
              ["Volume counted up to", c.inputs.volumeCutoff ? time(c.inputs.volumeCutoff) : "Unavailable"],
            ]}
          />
        </div>
      </Section>
      <Section title="Scores" id="scores" about="Two marks out of 100. They decide what is worth looking at first. They are not a chance of making money.">
        <Scores c={c} />
      </Section>
      <div id="more" className="grid scroll-mt-4 gap-8 md:grid-cols-2">
        <Section title="Past decisions" about="What the app concluded earlier, and why it changed its mind.">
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
        <Section title="Claim history" about="How the story grew, for example from rumor to confirmed.">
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
        <Section title="Related companies" about="Suppliers, customers or rivals that the same news could affect.">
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
        <Section title="Next 30 days" about="Dates already known for this company. Prices can jump on them.">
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
      <Section
        title="From filings"
        about="The company’s own reported numbers. Compare the size of the news with its revenue: a $5M contract is big for a small company and nothing for a giant."
      >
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
      <Section title="Your notes" id="notes" about="Write down what you think now. It is the best way to learn from it later.">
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
