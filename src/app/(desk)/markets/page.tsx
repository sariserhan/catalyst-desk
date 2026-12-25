import type { Metadata } from "next";
import { dateTime, shortDay, time } from "@/components/format";
import { More, Top, Waiting } from "@/components/market";
import { StockTable } from "@/components/sheet";
import { Credit } from "@/components/talk";
import { Guide, Section } from "@/components/ui";
import { ready } from "@/server/db";
import { lists, stocks } from "@/server/market";
import { appNow, shell } from "@/server/queries";
export const metadata: Metadata = { title: "Stocks" };
export default async function Stocks() {
  const sql = await ready(),
    now = await appNow(sql),
    [l, table, sh] = await Promise.all([lists(sql, now, ["market:summary"]), stocks(sql, now), shell()]),
    summary = l["market:summary"]?.value,
    open = sh.phase === "open";
  return (
    <div className="space-y-6">
      <Top title="Stocks">The largest companies, with their price, how people talk about them and how that compares. Click a heading to sort.</Top>
      <section aria-label="Market summary" className="card">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2>Market summary</h2>
          <p className="text-sm">
            <span aria-hidden="true" className={`mr-1.5 inline-block size-2 rounded-full ${open ? "bg-up" : "bg-bad"}`} />
            <strong className="font-semibold">Market {open ? "open" : "closed"}</strong> <span className="text-soft">{time(now)}</span>
          </p>
        </div>
        {summary ? (
          <>
            <p className="mt-3 max-w-[90ch]">{summary.headline}</p>
            <p className="mt-1 text-sm text-soft">Written by SentiSense’s computer on {dateTime(summary.at)}. This app has not checked it.</p>
            {summary.parts.length > 0 && (
              <details className="mt-3">
                <summary className="font-medium">Read the full analysis</summary>
                <div className="mt-3 grid gap-x-8 gap-y-4 text-sm lg:grid-cols-2">
                  {summary.parts.map((p) => (
                    <div key={p.title}>
                      <h3>{p.title}</h3>
                      <ul className="mt-1 space-y-1.5 text-soft">
                        {p.lines.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </>
        ) : (
          <p className="mt-2 text-sm text-soft">No summary has been read yet. It arrives twice on each trading day.</p>
        )}
      </section>
      <Guide
        items={[
          [
            "Bullish and bearish",
            "Bullish means people write as if the price will rise. Bearish means they expect a fall. It is an opinion of a crowd, not a forecast.",
          ],
          ["The number under it", "How strong the mood is. Between −5 and +5 it means nothing. Above 23 or below −23 it is very strong."],
          ["Rating", "A grade from A to F that SentiSense gives by its own method. This app does not use it, and an A is not a reason to buy."],
          ["Share of talk", "Out of everything people write about stocks, how much is about this one. Famous companies always lead."],
          ["Above 1-year low", "+40% means the price is 40% higher than its lowest point of the last year."],
          ["The + button", "It puts the stock on your watch list, so this app keeps an eye on it."],
        ]}
      />
      {table ? (
        <>
          <StockTable rows={table.rows} />
          <p className="text-xs text-soft">
            {table.priced} prices by Alpaca from {open ? `${dateTime(table.pricedAt)}, 15 minutes late` : `the ${shortDay(table.day)} close`}. Everything else
            by SentiSense, read {dateTime(table.at)}. None of it changes this app’s scores.
          </p>
        </>
      ) : (
        <Section title="No list yet">
          <Waiting when="The list arrives twice on each trading day." />
        </Section>
      )}
      <More href="/markets/map">See the map, and what rose and fell the most</More>
      <Credit />
    </div>
  );
}
