import type { Metadata } from "next";
import { ago } from "@/components/format";
import { Named, Top, Waiting } from "@/components/market";
import { Credit, MoodTag } from "@/components/talk";
import { Guide, Section } from "@/components/ui";
import { moodOf } from "@/domain/talk";
import { ready } from "@/server/db";
import { known, lists } from "@/server/market";
import { appNow } from "@/server/queries";
export const metadata: Metadata = { title: "Products" };
export default async function Products() {
  const sql = await ready(),
    now = await appNow(sql),
    kept = (await lists(sql, now, ["market:products"]))["market:products"],
    list = (kept?.value ?? []).toSorted((a, b) => (b.growth ?? -9) - (a.growth ?? -9)),
    company = await known(
      sql,
      now,
      list.flatMap((x) => x.symbol ?? []),
    );
  return (
    <div className="space-y-6">
      <Top title="Which products are people talking about?">
        A product everybody suddenly talks about can show up in a company’s sales months later. Fastest growing first.
        {kept ? ` Read ${ago(kept.at, now)}.` : ""}
      </Top>
      <Guide
        items={[
          ["Growth", "+40% means 40% more mentions this week than the week before."],
          ["Mood matters", "Talk also grows when something breaks. A worried mood with fast growth is usually bad news."],
          ["Big company, small product", "One popular phone cover does not move a giant. Ask how much of the company’s sales it could be."],
          ["No company beside it", "The maker is not on the stock market, or this app does not follow it."],
        ]}
      />
      <Section title="Products in focus" aside={list.length ? `${list.length} products` : undefined}>
        {list.length ? (
          <ul className="divide-y divide-rule">
            {list.map((x) => (
              <li
                key={x.name}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 py-2.5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_10rem_9rem_5rem]"
              >
                <span className="truncate font-medium">{x.name}</span>
                <span className="order-last min-w-0 md:order-none">
                  {x.symbol ? <Named symbol={x.symbol} company={company} /> : <span className="text-sm text-soft">No listed company</span>}
                </span>
                <span className="hidden md:block">{x.tone ? <MoodTag mood={moodOf(x.tone)} /> : null}</span>
                <span className="hidden text-right text-sm text-soft md:block">{x.mentions.toLocaleString("en-US")} mentions</span>
                <strong className="text-right font-semibold">
                  {x.growth === null ? "New" : `${x.growth > 0 ? "+" : x.growth < 0 ? "−" : ""}${Math.abs(Math.round(x.growth * 100))}%`}
                </strong>
              </li>
            ))}
          </ul>
        ) : (
          <Waiting when="The list arrives each trading day after 10 AM Eastern." />
        )}
      </Section>
      <Credit />
    </div>
  );
}
