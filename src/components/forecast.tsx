import type { ahead } from "@/server/queries";
import { etDate } from "@/domain/time";
import { pct, plainDay, usd } from "./format";
import { OutlookChart } from "./outlook";
import { Guide } from "./ui";
/** The first day whose candle could show a reaction. News after the 4 PM close belongs to the next day. */
export const reactionDay = (published: Date) => etDate(new Date(+published + 8 * 3600_000));
/** The daily chart, what it says in one paragraph, and how to read it. Used on Today and on each event. */
export function Forecast({
  symbol,
  data,
  news,
  scheduled = false,
  merger = false,
}: {
  symbol: string;
  data: Awaited<ReturnType<typeof ahead>>;
  news: string | null;
  scheduled?: boolean;
  merger?: boolean;
}) {
  if (!data)
    return <p className="text-sm text-soft">There are no daily prices up to the latest close, or a stock split is unresolved, so no chart is drawn.</p>;
  const { past, o, g, before } = data,
    last = past.at(-1)!,
    month = last.close / past[0]!.open - 1,
    final = g?.days.at(-1),
    end = o?.steps.at(-1),
    seen = !!news && news <= last.date;
  return (
    <div className="@container">
      <div className="grid gap-4 @5xl:grid-cols-[minmax(0,1fr)_20rem] @5xl:items-start @5xl:gap-8">
        <div className="min-w-0 space-y-4">
          <OutlookChart symbol={symbol} past={past} o={o} g={g} news={seen ? news : null} />
          <div className="note">
            <p>
              <strong className="font-semibold">What it shows. </strong>
              {symbol} last closed at {usd(last.close)}, {pct(last.close / before - 1)} from the day before and {pct(month)} over the month.
              {final &&
                ` The guess ends ${Math.abs(final.close / last.close - 1) < 0.0005 ? "about where it started" : `${final.close > last.close ? "higher" : "lower"}, at ${usd(final.close)}`} on ${plainDay(final.date)}.`}
              {end && ` By then this stock would usually be somewhere between ${usd(end.low80)} and ${usd(end.high80)}.`}
            </p>
            {g && (
              <p className="mt-2">
                <strong className="font-semibold">How much to trust the guess: very little. </strong>
                In our test on 1,369 stocks it got up or down right 50% of the time, the same as flipping a coin. For {symbol} it was right {g.tested.right}{" "}
                times out of {g.tested.periods}. Never buy or sell because of the blue part.
              </p>
            )}
            {scheduled && <p className="mt-2">A scheduled event falls inside these days, so the real move could be much larger than the shaded area.</p>}
            {merger && <p className="mt-2">If this company is being bought, the agreed price can hold the stock far steadier than this chart suggests.</p>}
            {news && !seen && <p className="mt-2">The news is newer than the last candle, so the chart does not show how the market reacted yet.</p>}
            {!o && <p className="mt-2">Looking ahead needs at least 60 days of prices, and this stock has fewer.</p>}
          </div>
        </div>
        <Guide
          open
          side
          title="How to read this chart"
          items={[
            ["Left to right is time", "Each candle is one trading day. Higher on the chart means a higher price, shown in dollars on the right."],
            [
              "One candle",
              "The thick part runs from the day's first price to its last. Hollow green means it ended higher than it began, solid red means lower. The thin lines reach the day's highest and lowest price.",
            ],
            ["Simple line", "Prefer less detail? The switch above joins up the closing prices and leaves out everything else."],
            ...(seen
              ? [["News came out", "The orange line marks the first trading day of this news. Compare the candles before and after it."] as [string, string]]
              : []),
            ...(g
              ? [
                  [
                    "The blue part has not happened",
                    `We looked for the time this stock moved most like it has lately, which was the two weeks up to ${plainDay(g.alike[0]!)}. The blue part repeats what happened next, starting from today's price.`,
                  ] as [string, string],
                ]
              : []),
            ...(o
              ? [
                  [
                    "The shaded area",
                    `How far the stock normally wanders. It stayed inside this kind of area in ${o.tested.in80} of ${o.tested.periods} earlier checks. A wide area means a jumpy, riskier stock.`,
                  ] as [string, string],
                ]
              : []),
            [
              "What to look for",
              "Big candles right after the news mean the market cared. If the price already shot up, you may be late. If it rose and then fell back, buyers lost interest.",
            ],
          ]}
        />
      </div>
    </div>
  );
}
