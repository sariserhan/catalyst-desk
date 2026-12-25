import type { Card } from "@/server/queries";
import { PriceChart } from "./charts";
import { Guide } from "./ui";
/** The hours around the news, marked with when it came out, when it was noticed here, and the latest price. Used on Today and on each event. */
export function Closeup({ c, points }: { c: Card; points: { t: number; c: number }[] }) {
  if (points.length < 2)
    return <p className="text-sm text-soft">There are no 15-minute prices around this news yet. They are collected while the market is open.</p>;
  return (
    <>
      <PriceChart
        title={`${c.symbol}, 15-minute closes`}
        points={points}
        baseline={c.inputs.baseline?.price ?? null}
        marks={[
          ...(c.first_public_at ? [{ t: +c.first_public_at, label: "Published", tone: "open" as const }] : []),
          { t: +c.first_detected_at, label: "First seen", tone: "good" as const },
        ]}
      />
      <div className="mt-3">
        <Guide
          items={[
            ["The dark line", "The price every 15 minutes. Nights and weekends are left out. The dot is the latest price."],
            ["The dashed line", "The price just before the news. Above it means the stock gained since then."],
            ["Published and First seen", "When the news came out, and when this app noticed it."],
            ["What to look for", "A quick rise that holds is a good sign. A spike that drops back to the dashed line means the market shrugged it off."],
          ]}
        />
      </div>
    </>
  );
}
