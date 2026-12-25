import type { Metadata } from "next";
import Link from "next/link";
import { Lead, PaperPreview, Scores, story, Watch } from "@/components/card";
import { Closeup } from "@/components/closeup";
import { Forecast, reactionDay } from "@/components/forecast";
import { dateTime, plainDay, usd, pct } from "@/components/format";
import { Held } from "@/components/held";
import { Facts, Foreign, Section, StateTag } from "@/components/ui";
import { etDate } from "@/domain/time";
import { ready } from "@/server/db";
import { ahead, appNow, card, cards, chart, lastVisit, position, quote, shell } from "@/server/queries";
export const metadata: Metadata = { title: "Today" };
export default async function Today() {
  const sql = await ready(),
    now = await appNow(sql),
    [all, held, sh, visit] = await Promise.all([cards(sql, now), position(sql), shell(), lastVisit(sql)]),
    sinceVisit = visit && visit < now && +now - +visit < 7 * 864e5,
    since = sinceVisit ? visit : new Date(+now - 864e5);
  const useful = all.filter((c) => ["paper_candidate", "watching", "data_unavailable", "extended"].includes(c.state)),
    lead = held?.event_id ? await card(sql, now, held.event_id) : useful[0],
    rest = useful
      .filter((c) => c.event_id !== lead?.event_id && c.symbol !== lead?.symbol)
      .filter((c, i, a) => a.findIndex((x) => x.symbol === c.symbol) === i)
      .slice(0, 2),
    qualifies = lead?.state === "paper_candidate";
  const [daily, points, upcoming, changes, hq] = await Promise.all([
    lead ? ahead(sql, lead.instrument_id, now) : null,
    lead ? chart(sql, lead.instrument_id, now, lead.first_public_at ?? lead.first_detected_at) : [],
    sql`select c.title, c.on_date::text, c.projected, c.binary_risk, i.symbol from desk.calendar_events c join lateral (select id, symbol from desk.instruments where issuer_id = c.issuer_id and valid_to is null order by security_type = 'common' desc, symbol limit 1) i on true where c.cancelled_at is null
      and (c.added_by <> 'finnhub' or exists (select 1 from desk.watchlist w where w.instrument_id = i.id and w.bucket <> 'upcoming') or exists (select 1 from desk.events e where e.issuer_id = c.issuer_id and e.stage not in ('superseded','expired'))) and c.available_at <= ${now} and c.on_date between ${etDate(now)} and ${etDate(new Date(+now + 14 * 864e5))} order by c.on_date, c.added_by = 'finnhub', i.symbol limit 5`,
    sql`select t.at, t.to_stage, e.id, e.title, i.symbol from desk.event_transitions t join desk.events e on e.id = t.event_id join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null where t.at <= ${now} and t.at > ${since} and e.relation = 'direct' order by t.id desc limit 5`,
    held ? quote(sql, held.instrument_id, now) : null,
  ]);
  return (
    <div className="space-y-8">
      {held && <Held p={held} q={hq} now={now} />}
      {!held && !qualifies && (
        <p className="rounded-md bg-raised px-3 py-2">
          {sh.ok ? (
            <>
              <strong className="font-semibold">No setup qualifies right now.</strong> That is a normal result.{" "}
              {lead
                ? "No stock passes every rule, so there is nothing to buy, even for practice. The closest one is below."
                : "Nothing new is worth watching either."}{" "}
              <Link className="link" href="/learn">
                New here? Start with Learn
              </Link>
            </>
          ) : (
            <>
              <strong className="font-semibold">Nothing has been scanned yet.</strong>{" "}
              <Link className="link" href="/settings">
                Connect a source or import prices
              </Link>{" "}
              to begin.
            </>
          )}
        </p>
      )}
      {lead ? (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_17rem]">
          <div className="min-w-0">
            <Lead c={lead}>
              <div className="mt-4 flex flex-wrap items-start gap-2">
                <Link className="btn" href={`/event/${lead.event_id}`}>
                  See the evidence
                </Link>
                <Watch c={lead} />
              </div>
              {!held && (
                <div className="mt-3">
                  <PaperPreview c={lead} now={now} />
                </div>
              )}
            </Lead>
            <div className="mt-6">
              <Section title="The price, and a guess at the next five days">
                <Forecast
                  symbol={lead.symbol}
                  data={daily}
                  news={reactionDay(lead.first_public_at ?? lead.first_detected_at)}
                  merger={lead.family === "merger"}
                />
              </Section>
            </div>
            <div className="mt-6">
              <Section title="The hours around the news" about="Whether the price moved when the news came out.">
                <Closeup c={lead} points={points} />
              </Section>
            </div>
            <div className="mt-4 space-y-2">
              <details className="border-t pt-3">
                <summary className="font-medium">Why this one?</summary>
                <div className="mt-3">
                  <Scores c={lead} />
                </div>
              </details>
              <details className="border-t pt-3">
                <summary className="font-medium">What would change it?</summary>
                <div className="mt-3">
                  <Facts
                    items={[
                      ["To improve", lead.blockers.map((b) => b.text).join("; ") || "It already meets every rule"],
                      ["To reject", story(lead).invalidation],
                    ]}
                  />
                </div>
              </details>
            </div>
          </div>
          <aside className="space-y-6">
            <Section title="Alternatives" about="The next best stories, if the main one does not interest you.">
              {rest.length ? (
                <ul className="space-y-4">
                  {rest.map((c) => (
                    <li key={c.event_id}>
                      <StateTag state={c.state} /> {c.foreign && <Foreign />}
                      <p className="mt-1 text-sm">
                        <Link className="link font-medium" href={`/event/${c.event_id}`}>
                          {c.symbol}: {c.title}
                        </Link>
                      </p>
                      <p className="text-sm text-soft">
                        {c.blockers[0]?.text ?? "Also qualifies, with a lower score"}
                        {held ? ". Research only while a position is open" : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-soft">None worth your time.</p>
              )}
            </Section>
            <Section title={sinceVisit ? "Since your last visit" : "Last 24 hours"} about="Stories whose status changed, for example from rumor to confirmed.">
              {changes.length ? (
                <ul className="space-y-2 text-sm">
                  {changes.map((c, i) => (
                    <li key={i}>
                      <Link className="link" href={`/event/${c.id}`}>
                        {c.symbol} {c.to_stage}
                      </Link>
                      <span className="block text-soft">{dateTime(c.at)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-soft">Nothing changed.</p>
              )}
            </Section>
            <Section title="Coming up" about="Known dates that could move a price sharply up or down.">
              {upcoming.length ? (
                <ul className="space-y-2 text-sm">
                  {upcoming.map((u, i) => (
                    <li key={i}>
                      {u.symbol}: {u.title}
                      <span className="block text-soft">
                        {plainDay(u.on_date)}
                        {u.projected ? ", expected" : ""}
                        {u.binary_risk ? ". Can gap either way" : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-soft">No dated events recorded. That does not mean there are none.</p>
              )}
            </Section>
          </aside>
        </div>
      ) : null}
      <p className="text-sm text-soft">
        {sh.ok} of {sh.total} sources have reported. {all.length} developments checked in the last five days.
        {lead
          ? ` Prices for ${lead.symbol}: ${usd(lead.bid)} bid, ${usd(lead.ask)} ask. Volume ${lead.features.relVolume ? `${lead.features.relVolume.toFixed(1)}× usual` : "not comparable"}; the market (SPY) ${pct(lead.features.spy)} today.`
          : ""}
      </p>
    </div>
  );
}
