import type { Metadata } from "next";
import { dateTime, shortDay } from "@/components/format";
import { Funds, Top, Waiting } from "@/components/market";
import { FundTable } from "@/components/sheet";
import { Credit } from "@/components/talk";
import { Guide, Section } from "@/components/ui";
import { ready } from "@/server/db";
import { board, etfs, lists } from "@/server/market";
import { appNow, shell } from "@/server/queries";
export const metadata: Metadata = { title: "ETFs" };
const GROUPS = [
  ["index", "The US market", "Whole baskets of US companies."],
  ["other", "Other markets", "Things that are not shares, each through one fund that follows it."],
  ["industry", "Industries", "Which kinds of companies did well."],
  ["world", "Other countries", "Traded in New York, so they also move while those countries sleep."],
] as const;
export default async function FundsPage() {
  const sql = await ready(),
    now = await appNow(sql),
    [l, sh, table] = await Promise.all([lists(sql, now, ["market:now"]), shell(), etfs(sql, now)]),
    b = await board(sql, l);
  return (
    <div className="space-y-6">
      <Top title="ETFs">
        An ETF is a fund you can buy like one share: a basket of many companies, or of gold or oil. Its price tells you how that whole market is doing.
        {b ? ` ${sh.phase === "open" ? `Read ${dateTime(b.at)}, 15 minutes late.` : `Final prices from ${shortDay(b.day)}.`}` : ""}
      </Top>
      <Guide
        items={[
          ["AUM", "All the money people have put in. A large fund is easy to buy and sell at a fair price."],
          ["Expense", "What the fund takes each year for its work. 0.03% is $3 for every $10,000. It adds up, so cheaper is better."],
          ["Mood and analyst upside", "The opinion about the companies inside, where a larger company counts for more. Analysts are too hopeful on average."],
          ["The bars", "Right means it rose, left means it fell. Within one box, a longer bar is a bigger move."],
          ["How to use it", "If your stock fell 2% and its whole industry fell 2%, the company probably did nothing wrong."],
          ["Why funds are popular", "One bad company cannot sink a basket of 500. Many beginners start with a fund instead of single stocks."],
          ["What not to do", "Fear, oil and bitcoin funds do not follow their market exactly over months. Read them for the day only."],
        ]}
      />
      {table ? (
        <FundTable rows={table.rows} />
      ) : (
        <Section title="No list yet">
          <Waiting when="The list of funds arrives once on each trading day." />
        </Section>
      )}
      {b ? (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          {GROUPS.map(([key, title, about]) => (
            <Section key={key} title={title} about={about}>
              <Funds about list={b.funds.filter((f) => f.group === key).sort((x, y) => (key === "industry" || key === "world" ? y.change - x.change : 0))} />
            </Section>
          ))}
        </div>
      ) : (
        <Section title="No prices yet">
          <Waiting when="Prices arrive every 15 minutes while the market is open." />
        </Section>
      )}
      <Credit />
    </div>
  );
}
