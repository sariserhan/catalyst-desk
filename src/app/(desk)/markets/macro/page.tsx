import type { Metadata } from "next";
import { dateTime, pct, plainDay, shortDay } from "@/components/format";
import { Top, Trend, Waiting } from "@/components/market";
import { Credit, MoodTag } from "@/components/talk";
import { Guide, Out, Section, Tag } from "@/components/ui";
import { backdrop, families, RELEASES, type Lean } from "@/domain/economy";
import { yearly } from "@/domain/market";
import { moodFrom } from "@/domain/talk";
import { addDays, etDate } from "@/domain/time";
import { ready } from "@/server/db";
import { economy, fedNews, lists } from "@/server/market";
import { appNow } from "@/server/queries";
export const metadata: Metadata = { title: "Macro" };
const month = (x: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" }).format(new Date(`${x}-01T00:00:00Z`));
const Big = ({ value, children }: { value: string; children: React.ReactNode }) => (
  <p className="mb-4">
    <span className="text-3xl font-semibold tracking-tight">{value}</span> <span className="text-sm text-soft">{children}</span>
  </p>
);
const LEAN: Record<`${Lean}`, { word: string; tone: "good" | "bad" | "plain"; says: string }> = {
  "1": { word: "Supportive", tone: "good", says: "Most of these numbers are the kind that usually help share prices." },
  "0": { word: "Neutral", tone: "plain", says: "The good and the bad signs roughly balance out." },
  "-1": { word: "Hostile", tone: "bad", says: "Most of these numbers are the kind that usually hold share prices back." },
};
const LeanTag = ({ lean }: { lean: Lean | null }) => (lean === null ? <Tag>Not read yet</Tag> : <Tag tone={LEAN[`${lean}`].tone}>{LEAN[`${lean}`].word}</Tag>);
const dayName = (x: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${x}T00:00:00Z`));
export default async function Macro() {
  const sql = await ready(),
    now = await appNow(sql),
    [e, l, news] = await Promise.all([economy(sql, now), lists(sql, now, ["economy:fed"]), fedNews(sql, now)]),
    rates = e.rates ?? [],
    rate = rates.at(-1),
    living = yearly(e.prices ?? []),
    jobless = (e.jobless ?? []).slice(0, 24),
    fed = l["economy:fed"]?.value,
    list = families(e),
    all = backdrop(list),
    today = etDate(now),
    ahead = RELEASES.filter((r) => r.date >= today && r.date <= addDays(today, 28)),
    decision = RELEASES.find((r) => r.date >= today && r.what === "Central bank decision");
  return (
    <div className="space-y-6">
      <Top title="Macro: the economy behind the stock market">
        Some numbers push every stock at once. This page reads the official ones and says whether each usually helps or hurts share prices.
      </Top>
      <section aria-label="The backdrop" className="card">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2>Is the economy helping shares right now?</h2>
          {all && <LeanTag lean={all.lean} />}
        </div>
        {all ? (
          <>
            <p className="mt-3 flex flex-wrap items-baseline gap-x-3">
              <span
                className={`text-3xl font-semibold tracking-tight ${all.lean > 0 ? "text-good" : all.lean < 0 ? "text-bad" : ""}`}
              >{`${LEAN[`${all.lean}`].word} backdrop`}</span>
              <span className="text-soft">
                {all.good} supportive, {all.flat} neutral, {all.bad} hostile
              </span>
            </p>
            <p className="mt-1 max-w-prose text-soft">
              {LEAN[`${all.lean}`].says} It describes today. It is not a forecast, and shares often rise in a hostile backdrop and fall in a supportive one.
            </p>
          </>
        ) : (
          <p className="mt-2 text-sm text-soft">Too few numbers have been read to say. They arrive within a day of starting the app.</p>
        )}
      </section>
      <section aria-label="Economic calendar">
        <h2>Which numbers come out next?</h2>
        <p className="mb-3 text-sm text-soft">
          The next four weeks. The whole market can jump at the minute one of these comes out.
          {decision && ` The next central bank decision is on ${dayName(decision.date)}.`}
        </p>
        {ahead.length ? (
          <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {ahead.map((r) => (
              <li key={r.date + r.what} className="card p-3 text-sm sm:p-3">
                <p className="text-soft">
                  {dayName(r.date)}, {r.time} ET
                </p>
                <p className="font-semibold">
                  <Out href={r.url}>{r.what}</Out>
                </p>
                <p className="text-soft">{r.about}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-soft">
            {today > RELEASES.at(-1)!.date
              ? "The stored calendar has ended and needs this year’s dates."
              : "None of the large reports is due in the next four weeks."}
          </p>
        )}
      </section>
      <Guide
        items={[
          ["Supportive, neutral, hostile", "Whether numbers like this have usually been good, unimportant or bad for share prices in general."],
          [
            "How the word is chosen",
            "Each number is held against a fixed limit written into this app. The families then get one vote each. Nobody has tested these limits.",
          ],
          ["The odd part", "Good news for people can be bad news for shares, because it can keep interest rates high."],
          ["How to use it", "As the weather, not as a signal. This page never changes a score or a trading rule in this app."],
        ]}
      />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 2xl:grid-cols-3">
        {list.map((f) => (
          <Section key={f.key} title={f.name} about={f.about} aside={<LeanTag lean={f.lean} />}>
            {f.readings.length ? (
              <ul className="divide-y divide-rule">
                {f.readings.map((r) => (
                  <li key={r.name} className="py-2.5 text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-medium">{r.name}</span>
                      <strong className={`font-semibold whitespace-nowrap ${r.lean > 0 ? "text-good" : r.lean < 0 ? "text-bad" : ""}`}>
                        {r.value}
                        <span className="sr-only">, {LEAN[`${r.lean}`].word.toLowerCase()}</span>
                      </strong>
                    </div>
                    <p className="text-soft">
                      {r.note[0]!.toUpperCase() + r.note.slice(1)}. {r.why} <span className="whitespace-nowrap">({r.as})</span>
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-soft">Nothing has been read yet.</p>
            )}
            <p className="mt-3 text-xs text-soft">
              Source: <Out href={f.source.url}>{f.source.name}</Out>
            </p>
          </Section>
        ))}
      </div>
      <h2>A closer look</h2>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Section title="Interest on a 10-year US government loan" about="The most watched interest rate in the world. House loans follow it.">
          {rate ? (
            <>
              <Big value={`${rate.ten.toFixed(2)}%`}>on {plainDay(rate.date)}</Big>
              <Trend unit="%" label="10-year interest rate by day" points={rates.map((r) => ({ at: shortDay(r.date), value: r.ten }))} />
              <p className="mt-4 text-sm text-soft">
                Loans for two years pay {rate.two.toFixed(2)}% and for three months {rate.short.toFixed(2)}%.{" "}
                {rate.short > rate.ten
                  ? "Short loans pay more than long ones. That is unusual, and has often come before a weak economy."
                  : "Long loans pay more than short ones, which is normal."}
              </p>
            </>
          ) : (
            <Waiting when="The Treasury publishes these once each trading day." />
          )}
        </Section>
        <Section title="How fast prices rise" about="What people pay for daily life, compared with the same month a year before.">
          {living.length ? (
            <>
              <Big value={pct(living[0]!.change)}>in {month(living[0]!.month)}. The central bank aims for about 2%</Big>
              <Trend
                unit="%"
                label="Yearly change in consumer prices by month"
                points={living
                  .slice(0, 24)
                  .toReversed()
                  .map((x) => ({ at: month(x.month), value: x.change * 100 }))}
              />
            </>
          ) : (
            <Waiting when="The Bureau of Labor Statistics publishes this once a month." />
          )}
        </Section>
        <Section title="People looking for work" about="The share of people who want a job and have none.">
          {jobless.length ? (
            <>
              <Big value={`${jobless[0]!.value.toFixed(1)}%`}>in {month(jobless[0]!.month)}</Big>
              <Trend unit="%" label="Unemployment by month" points={jobless.toReversed().map((x) => ({ at: month(x.month), value: x.value }))} />
            </>
          ) : (
            <Waiting when="The Bureau of Labor Statistics publishes this once a month." />
          )}
        </Section>
        <Section title="The central bank" about="The Federal Reserve sets the interest rate every other rate follows. A surprise from it moves everything.">
          {fed && (
            <p className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              How people talk about it: <MoodTag mood={moodFrom(fed.value)} />
              <span className="text-soft">week of {shortDay(fed.week)}</span>
            </p>
          )}
          {news.length ? (
            <ul className="divide-y divide-rule text-sm">
              {news.map((n, i) => (
                <li key={i} className="py-2">
                  <Out href={n.url}>{n.title}</Out>
                  <span className="block text-soft">{dateTime(n.at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">No announcements collected yet.</p>
          )}
        </Section>
      </div>
      <p className="text-xs text-soft">
        Official numbers by the US Treasury, the Bureau of Labor Statistics and the Federal Reserve. Fund prices by Alpaca. Not shown, because their offices
        give them to programs only with a registered key or not at all: weekly jobless claims, house building, shop sales, factory surveys, the amount of money,
        and the price measure the central bank prefers.
      </p>
      <Credit />
    </div>
  );
}
