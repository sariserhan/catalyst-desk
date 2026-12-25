import type { Metadata } from "next";
import { plainDay } from "@/components/format";
import { Named, Top, Waiting } from "@/components/market";
import { Credit } from "@/components/talk";
import { Guide, Section } from "@/components/ui";
import type { Bet } from "@/providers/sentisense";
import { ready } from "@/server/db";
import { known, lists, type Known } from "@/server/market";
import { appNow } from "@/server/queries";
export const metadata: Metadata = { title: "Options" };
/** Bets on a fall for each bet on a rise, in words. */
const lean = (x: number | null) => (x === null ? "Not known" : x < 0.5 ? "Mostly on a rise" : x > 1.5 ? "Mostly on a fall" : "Both ways");
const Table = ({ list, company, label }: { list: Bet[]; company: Known; label: string }) => (
  <div className="scroll" tabIndex={0} role="region" aria-label={label}>
    <table className="table min-w-xl">
      <thead>
        <tr>
          <th>Name</th>
          <th>Expected move in 5 days</th>
          <th>Bets</th>
          <th>Nerves, 0 to 100</th>
          <th>Unusual trades</th>
        </tr>
      </thead>
      <tbody>
        {list.map((x) => (
          <tr key={x.symbol}>
            <td className="max-w-56">
              <Named symbol={x.symbol} company={company} plain={x.name} />
            </td>
            <td className="font-medium">{x.move === null ? "Not known" : `±${(x.move * 100).toFixed(1)}%`}</td>
            <td>{lean(x.falls)}</td>
            <td>{x.nerves ?? "Not known"}</td>
            <td>{x.unusual || "None"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
export default async function Options() {
  const sql = await ready(),
    now = await appNow(sql),
    bets = (await lists(sql, now, ["market:options"]))["market:options"]?.value,
    company = await known(sql, now, bets?.stocks.map((x) => x.symbol) ?? []);
  return (
    <div className="space-y-6">
      <Top title="Where do traders expect a big move?">
        An option is a bet that a price will rise or fall before a certain day. What people pay for these bets shows how big a move they expect.
      </Top>
      <Guide
        items={[
          [
            "Expected move",
            "±6% means traders think the price will stay within 6% of today’s, up or down, about two times out of three. It never says which way.",
          ],
          ["Bets", "Whether more bets are placed on a rise or on a fall. Large investors also use them as insurance, so this is a weak hint."],
          ["Nerves", "0 means options on this stock are as cheap as they have been all year. 100 means people pay the most to protect themselves."],
          ["Please do not trade these", "Options can lose all their money in days. This app never trades them, and this page is only for reading the mood."],
        ]}
      />
      {bets ? (
        <>
          <Section title="The whole market" about={`From ${plainDay(bets.day)}.`}>
            <dl className="grid gap-6 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-soft">Bets on a fall for every 100 on a rise</dt>
                <dd className="text-2xl font-semibold tracking-tight">{bets.falls === null ? "Not known" : Math.round(bets.falls * 100)}</dd>
                <dd className="text-soft">Under 70 is confident, over 100 is worried.</dd>
              </div>
              <div>
                <dt className="text-soft">Nerves of a typical stock, 0 to 100</dt>
                <dd className="text-2xl font-semibold tracking-tight">{bets.nerves ?? "Not known"}</dd>
                <dd className="text-soft">Low means nobody expects trouble. That can also be wrong.</dd>
              </div>
            </dl>
          </Section>
          <Section title="Stocks with the most unusual options" about="The 25 that stood out most that day. The free plan shows no more.">
            <Table list={bets.stocks} company={company} label="Stocks with unusual options" />
          </Section>
          <Section title="Funds with the most unusual options">
            <Table list={bets.funds} company={company} label="Funds with unusual options" />
          </Section>
        </>
      ) : (
        <Section title="Nothing here yet">
          <Waiting when="The list arrives each trading day after 10 AM Eastern." />
        </Section>
      )}
      <Credit />
    </div>
  );
}
