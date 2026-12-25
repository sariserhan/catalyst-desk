import type { Metadata } from "next";
import Link from "next/link";
import { ago, dateTime, shortDay } from "@/components/format";
import { CountLines, Credit, Level, Meter, MoodBars, MoodCell, MoodKey, MoodTag, Reason, timesText, Where } from "@/components/talk";
import { Guide, Section } from "@/components/ui";
import { moodFrom } from "@/domain/talk";
import { ready } from "@/server/db";
import { appNow } from "@/server/queries";
import { talkPage, type Mover, type Story } from "@/server/talk";
export const metadata: Metadata = { title: "Talk" };
const SHOW: [string, string, (s: Story | null) => boolean][] = [
  ["all", "All", () => true],
  ["news", "Real news found", (s) => s?.stage === "confirmed"],
  ["unproven", "Unproven story", (s) => !!s && s.stage !== "confirmed"],
  ["none", "No reason found", (s) => !s],
];
/** 0 is fear and 100 is greed. */
const feeling = (x: number) => (x < 25 ? "Very worried" : x < 45 ? "Worried" : x <= 55 ? "Calm" : x <= 75 ? "Hopeful" : "Very hopeful");
const signed = (x: number) => (x > 0 ? `+${x}` : `${x}`);
const Swing = ({ title, about, list }: { title: string; about: string; list: Mover[] }) => (
  <div className="min-w-0">
    <h3>{title}</h3>
    <p className="mb-2 text-sm text-soft">{about}</p>
    {list.length ? (
      <ul className="divide-y divide-rule">
        {list.map((m) => (
          <li key={m.symbol} className="py-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <Link href={`/talk/${m.symbol}`} prefetch={false} className="min-w-0 truncate hover:underline">
                <span className="font-semibold">{m.symbol}</span> <span className="text-sm text-soft">{m.name}</span>
              </Link>
              <span className="text-sm whitespace-nowrap">
                {signed(m.month)} → <strong className="font-semibold">{signed(m.week)}</strong>
              </span>
            </div>
            <div className="mt-1">
              <Reason story={m.story} short />
            </div>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-soft">None right now.</p>
    )}
  </div>
);
export default async function Talk({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await searchParams,
    sql = await ready(),
    now = await appNow(sql),
    { rows, movers, mood, stories } = await talkPage(sql, now),
    show = SHOW.find((s) => s[0] === p.show) ?? SHOW[0]!,
    loud = rows.loud.filter((r) => show[2](r.story)).slice(0, 25),
    counted = [...rows.loud, ...rows.normal].reduce<Date | null>(
      (m, r) => [m, r.reddit_at, r.read_at].filter((x): x is Date => !!x).sort((a, b) => +b - +a)[0] ?? null,
      null,
    ),
    empty = !rows.loud.length && !rows.normal.length && !mood && !movers.length && !stories;
  return (
    <div className="space-y-6">
      <div>
        <h1>What people are talking about</h1>
        <p className="mt-1 max-w-prose text-soft">
          Which stocks the crowd suddenly cares about, whether it is hopeful or worried, and whether there is real news behind it.
          {counted ? ` Counted ${ago(counted, now)}.` : ""}
        </p>
      </div>
      <Guide
        items={[
          [
            "What 3× means",
            "Three times as much talk as this stock normally gets. Famous stocks are always talked about, so they only appear at the top when something changed.",
          ],
          [
            "What to look at first",
            "The label on the right. “Real news found” means this app traced a story to the company or an official source. “No confirmed reason found” means it could be hype.",
          ],
          ["What the bars show", "The mood on each day for about a month. Bars above the line were hopeful days, bars below were worried days."],
          [
            "What not to do",
            "Do not buy because people are excited. By the time everybody talks, the price has often moved already. Talk never changes this app’s scores.",
          ],
        ]}
      />
      {empty && (
        <Section title="Nothing has been counted yet">
          <p className="max-w-prose text-sm text-soft">
            Reddit counts arrive every half hour while the collector runs. Mood, stories and post links need a free SentiSense key and arrive on trading days
            between 8 AM and 8 PM Eastern.{" "}
            <Link className="link" href="/settings">
              See the sources
            </Link>
          </p>
        </Section>
      )}
      {mood && (
        <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
          <Section title="How does the whole market feel?" about="0 is panic, 100 is greed, 50 is calm." aside={dateTime(mood.at)}>
            <p className="flex flex-wrap items-baseline gap-x-3">
              <span className="text-3xl font-semibold tracking-tight">{feeling(mood.score)}</span>
              <span className="text-soft">
                {mood.score} of 100{mood.change === null ? "" : `, ${signed(mood.change)} in a week`}
              </span>
            </p>
            <Meter value={mood.score} />
            <div className="mb-5 flex justify-between text-xs text-soft" aria-hidden="true">
              <span>Panic</span>
              <span>Calm</span>
              <span>Greed</span>
            </div>
            {mood.history.length > 1 && (
              <>
                <MoodBars
                  tall
                  middle={50}
                  scores={mood.history.map((h) => h.score)}
                  names={mood.history.map((h) => shortDay(h.date))}
                  label={`Market mood each trading day from ${shortDay(mood.history[0]!.date)} to ${shortDay(mood.history.at(-1)!.date)}, now ${mood.score} of 100`}
                />
                <div className="mt-1 mb-2 flex justify-between text-xs text-soft">
                  <span>{shortDay(mood.history[0]!.date)}</span>
                  <span>{shortDay(mood.history.at(-1)!.date)}</span>
                </div>
                <MoodKey />
                <details className="mt-3 text-sm">
                  <summary>Show as a table</summary>
                  <table className="table mt-2">
                    <thead>
                      <tr>
                        <th>Day</th>
                        <th>Mood, 0 to 100</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mood.history.toReversed().map((h) => (
                        <tr key={h.date}>
                          <td>{shortDay(h.date)}</td>
                          <td>{h.score}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </>
            )}
          </Section>
          <Section title="Which industries feel best?" about="The same 0 to 100 scale, with the change in a week.">
            <ul className="space-y-2.5 text-sm">
              {mood.sectors.map((s) => (
                <li key={s.name}>
                  <div className="flex justify-between gap-3">
                    <span>{s.name}</span>
                    <span>
                      <strong className="font-semibold">{s.score}</strong>
                      <span className="ml-2 inline-block w-9 text-right text-soft">{s.change === null ? "" : signed(s.change)}</span>
                    </span>
                  </div>
                  <Level value={s.score} />
                </li>
              ))}
            </ul>
          </Section>
        </div>
      )}
      {!empty && (
        <Section
          title="Who is suddenly being talked about?"
          about="At least one and a half times the normal amount of talk, biggest jump first."
          aside={`${rows.loud.length} stock${rows.loud.length === 1 ? "" : "s"}`}
        >
          <nav aria-label="Filter by reason" className="mb-2 flex flex-wrap gap-2">
            {SHOW.map(([key, label, test]) => (
              <Link
                key={key}
                href={key === "all" ? "/talk" : `/talk?show=${key}`}
                scroll={false}
                aria-current={key === show[0] ? "true" : undefined}
                className="btn min-h-8 rounded-full aria-[current]:border-ink aria-[current]:bg-ink aria-[current]:text-canvas"
              >
                {label} ({rows.loud.filter((r) => test(r.story)).length})
              </Link>
            ))}
          </nav>
          {loud.length ? (
            <>
              <ol className="divide-y divide-rule">
                {loud.map((r) => (
                  <li
                    key={r.symbol}
                    className="grid gap-x-6 gap-y-3 py-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)]"
                  >
                    <div className="min-w-0">
                      <Link href={`/talk/${r.symbol}`} prefetch={false} className="block truncate hover:underline">
                        <span className="text-base font-semibold">{r.symbol}</span> <span className="text-sm text-soft">{r.name}</span>
                      </Link>
                      <p>
                        <span className="text-2xl font-semibold tracking-tight">{timesText(r.times!)}</span>{" "}
                        <span className="text-sm text-soft">the normal talk</span>
                      </p>
                      <CountLines onReddit={r.onReddit} everywhere={r.everywhere} />
                    </div>
                    <MoodCell row={r} />
                    <div>
                      <h3 className="mb-1.5 text-xs font-medium text-soft">Where they talk</h3>
                      <Where shares={r.shares} />
                    </div>
                    <Reason story={r.story} />
                  </li>
                ))}
              </ol>
              <MoodKey />
            </>
          ) : (
            <p className="py-3 text-sm text-soft">
              {rows.loud.length
                ? "No stock here fits this filter."
                : "No stock is being talked about much more than normal. That is common on weekends and holidays."}
            </p>
          )}
        </Section>
      )}
      {movers.length > 0 && (
        <Section title="Where did the mood change?" about="This month’s average mood, then this week’s. 0 is neutral, above is hopeful, below is worried.">
          <div className="grid gap-8 md:grid-cols-2">
            <Swing
              title="Getting more hopeful"
              about="People feel better about these than they did all month."
              list={movers.filter((m) => m.week >= m.month).slice(0, 8)}
            />
            <Swing
              title="Getting more worried"
              about="People feel worse about these than they did all month."
              list={movers.filter((m) => m.week < m.month).slice(0, 8)}
            />
          </div>
        </Section>
      )}
      <div className={`grid gap-6 ${stories && rows.normal.length ? "lg:grid-cols-[3fr_2fr]" : ""}`}>
        {stories && (
          <Section
            title="What are the big stories?"
            about="Headlines the press and the crowd share most. This app has not checked them."
            aside={dateTime(stories.at)}
          >
            <ul className="divide-y divide-rule">
              {stories.list.slice(0, 12).map((s) => (
                <li key={s.title} className="py-2.5">
                  <p>{s.title}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
                    {s.tone === null ? null : <MoodTag mood={moodFrom(s.tone)} />}
                    {s.symbols.map((x) => (
                      <Link key={x} href={`/talk/${encodeURIComponent(x)}`} prefetch={false} className="link font-medium text-ink">
                        {x}
                      </Link>
                    ))}
                    <span>
                      {s.size} report{s.size === 1 ? "" : "s"}, {ago(s.at, now)}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {rows.normal.length > 0 && (
          <Section title="Who is always talked about?" about="Busy, but no busier than normal. Nothing new here.">
            <ul className="divide-y divide-rule">
              {rows.normal.slice(0, 12).map((r) => (
                <li key={r.symbol} className="flex items-center justify-between gap-3 py-2">
                  <Link href={`/talk/${r.symbol}`} prefetch={false} className="min-w-0 truncate hover:underline">
                    <span className="font-semibold">{r.symbol}</span> <span className="text-sm text-soft">{r.name}</span>
                  </Link>
                  <span className="text-sm whitespace-nowrap text-soft">{r.size} mentions</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
      <Credit />
    </div>
  );
}
