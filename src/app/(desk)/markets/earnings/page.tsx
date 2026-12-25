import type { Metadata } from "next";
import Link from "next/link";
import { pct, shortDay, usd } from "@/components/format";
import { Company, Top } from "@/components/market";
import { Credit, Reason } from "@/components/talk";
import { money } from "@/components/trades";
import { Guide, Section, Tag } from "@/components/ui";
import { weekOf, type Judged } from "@/domain/results";
import { etDate } from "@/domain/time";
import { ready } from "@/server/db";
import { reports, results } from "@/server/market";
import { appNow } from "@/server/queries";
export const metadata: Metadata = { title: "Earnings" };
const PER_DAY = 12;
/** The word carries the meaning, and the color repeats it. */
const Outcome = ({ r }: { r: Judged }) => (
  <strong className={`font-bold whitespace-nowrap ${r.verdict === "Beat" ? "text-good" : r.verdict === "Miss" ? "text-bad" : "text-soft"}`}>
    {r.verdict}
    {r.verdict !== "In line" && r.by !== null && ` ${pct(r.by)}`}
  </strong>
);
const PARTS = [
  ["before", "Before opening"],
  ["after", "After closing"],
  [null, "Time not announced"],
] as const;
const dayName = (x: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${x}T00:00:00Z`));
export default async function Earnings({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const next = (await searchParams).week === "next",
    sql = await ready(),
    now = await appNow(sql),
    [coming, out] = await Promise.all([reports(sql, now, 35, PER_DAY), results(sql, now)]),
    today = etDate(now),
    week = weekOf(today, next ? 1 : 0),
    soon = coming.filter((r) => r.on_date > week[4]! || (next && r.on_date < week[0]! && r.on_date >= today)),
    told = new Set(out.map((r) => `${r.symbol} ${r.date}`)),
    days = week.map((date) => ({
      date,
      list: [
        ...out
          .filter((r) => r.date === date)
          .slice(0, PER_DAY)
          .map((r) => ({ symbol: r.symbol, name: r.name, known: r.known, when: r.when, result: r })),
        ...coming
          .filter((r) => r.on_date === date && !told.has(`${r.symbol} ${date}`))
          .map((r) => ({
            symbol: r.symbol,
            name: r.name,
            known: true,
            when: /before the market/i.test(r.title) ? "before" : /after the market/i.test(r.title) ? "after" : null,
            result: null,
          })),
      ],
    })),
    big = out.slice(0, 60);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <Top title="Earnings calendar">
          Four times a year a company says how much it sold and earned. That day its price often jumps or drops. See who reports next, and how the last ones
          went.
        </Top>
        <nav aria-label="Week" className="flex gap-2">
          {[
            ["This week", "/markets/earnings", !next],
            ["Next week", "/markets/earnings?week=next", next],
          ].map(([label, href, on]) => (
            <Link
              key={String(href)}
              href={String(href)}
              scroll={false}
              aria-current={on ? "true" : undefined}
              className="btn aria-[current]:border-ink aria-[current]:bg-ink aria-[current]:text-canvas"
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>
      <Guide
        items={[
          [
            "Beat and Miss",
            "Before each report, analysts guess what the company earned per share. Beat means it earned more than that guess, Miss means less. The percentage says by how much.",
          ],
          [
            "Why a Beat can still fall",
            "The price moves on what people hoped for, which is often more than the official guess, and on what the company says about the months ahead.",
          ],
          [
            "The price move",
            "From the last price before the report to the first closing price after it. “Price not stored” means the company is too small or trades too little for this app to follow its price.",
          ],
          [
            "Why the date matters",
            "Holding a stock through its results is a coin toss with large stakes. This app will not call a stock a candidate just before its results.",
          ],
          [
            "Before or after the market",
            "Most companies report while the market is closed, so the price jumps at the next opening and you cannot get out in between.",
          ],
          ["Expected dates", "Dates come from a data service and can move. The company’s own website has the final word."],
        ]}
      />
      <section aria-label={next ? "Next week" : "This week"}>
        <h2>{next ? "Next week" : "This week"}</h2>
        <p className="mb-3 text-sm text-soft">
          Week of {shortDay(week[0]!)}, {days.reduce((n, d) => n + d.list.length, 0)} companies. The largest {PER_DAY} of each day.
        </p>
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {days.map((d) => (
            <div key={d.date} className={`card p-3 sm:p-3 ${d.date === today ? "border-ink" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                <h3>{dayName(d.date)}</h3>
                {d.date === today ? <Tag>Today</Tag> : <span className="text-sm text-soft">{d.list.length || "None"}</span>}
              </div>
              {PARTS.map(([when, label]) => {
                const list = d.list.filter((x) => x.when === when);
                return list.length ? (
                  <div key={label} className="mt-3">
                    <h4 className="text-xs font-medium text-soft">{label}</h4>
                    <ul>
                      {list.map((x) => (
                        <li key={x.symbol} className="py-1.5 text-sm">
                          <div className="flex items-baseline justify-between gap-2">
                            {x.known ? <Company symbol={x.symbol} /> : <span className="font-semibold">{x.symbol}</span>}
                            {x.result && <Outcome r={x.result} />}
                          </div>
                          <p className="truncate text-xs text-soft">{x.name}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null;
              })}
              {!d.list.length && <p className="mt-2 text-sm text-soft">No reports known</p>}
            </div>
          ))}
        </div>
      </section>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section title="Just reported" about="The last three weeks, newest day first. On the right is how the price answered.">
          {big.length ? (
            <ul className="divide-y divide-rule">
              {big.map((r) => (
                <li key={`${r.symbol} ${r.date}`} className="py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
                      {r.known ? (
                        <Company symbol={r.symbol} name={r.name} />
                      ) : (
                        <span>
                          <span className="font-semibold">{r.symbol}</span> <span className="text-sm text-soft">{r.name}</span>
                        </span>
                      )}
                      <Outcome r={r} />
                    </div>
                    <p className="text-sm whitespace-nowrap">
                      {r.move === null ? (
                        <span className="text-soft">{!r.priced ? "Price not stored" : r.when ? "Price answer not in yet" : "Time of day unknown"}</span>
                      ) : (
                        <>
                          <span className="text-soft">Price </span>
                          <strong className={`font-bold ${r.move > 0 ? "text-good" : r.move < 0 ? "text-bad" : "text-soft"}`}>{pct(r.move)}</strong>
                        </>
                      )}{" "}
                      <span className="ml-2 text-soft">{shortDay(r.date)}</span>
                    </p>
                  </div>
                  <p className="text-sm text-soft">
                    Earned {usd(r.actual)} a share, expected {usd(r.expected)}
                    {r.quarter ? `, ${r.quarter}` : ""}.{r.disputed && " Another data service expected a different figure and calls it the other way."}
                  </p>
                  {r.story && (
                    <div className="mt-1">
                      <Reason story={r.story} short />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">No results have been read yet. They arrive on trading days.</p>
          )}
        </Section>
        <Section title="Coming up" about={`After ${next ? "next" : "this"} week, the largest companies of each day.`}>
          {soon.length ? (
            <div className="space-y-4">
              {[...Map.groupBy(soon, (r) => r.on_date)].map(([date, rows]) => (
                <div key={date}>
                  <h3>{dayName(date)}</h3>
                  <ul className="divide-y divide-rule">
                    {rows.slice(0, 6).map((r) => (
                      <li key={r.symbol} className="flex items-baseline justify-between gap-3 py-1.5">
                        <Company symbol={r.symbol} name={r.name} />
                        <span className="text-sm whitespace-nowrap text-soft">{r.cap ? money(r.cap) : ""}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-soft">No company this app knows has a later date in the next five weeks.</p>
          )}
        </Section>
      </div>
      <p className="text-xs text-soft">
        Dates by Finnhub, results by SentiSense and Finnhub, price moves worked out by this app. Dollar figures on the right are what the whole company is
        worth.
      </p>
      <Credit />
    </div>
  );
}
