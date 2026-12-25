import type { Metadata } from "next";
import { big, plainDay } from "@/components/format";
import { Named, Top, Waiting } from "@/components/market";
import { Credit } from "@/components/talk";
import { money } from "@/components/trades";
import { Guide, Section } from "@/components/ui";
import type { Flow } from "@/providers/sentisense";
import { ready } from "@/server/db";
import { known, lists, type Known } from "@/server/market";
import { appNow } from "@/server/queries";
export const metadata: Metadata = { title: "Big investors" };
const List = ({ list, company }: { list: Flow[]; company: Known }) => (
  <ul className="divide-y divide-rule">
    {list.map((x) => (
      <li key={x.symbol} className="py-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <Named symbol={x.symbol} company={company} plain={x.name} />
          <strong className="font-semibold whitespace-nowrap">{money(Math.abs(x.value))}</strong>
        </div>
        <p className="mt-0.5 text-sm text-soft">
          {big(Math.abs(x.shares))} shares {x.shares < 0 ? "fewer" : "more"}
          {x.fresh ? `, ${x.fresh.toLocaleString("en-US")} investors bought it for the first time` : ""}.{" "}
          {x.hedge ? `Hedge funds ${x.hedge > 0 ? "added" : "cut"} ${big(Math.abs(x.hedge))} shares.` : ""}
        </p>
      </li>
    ))}
  </ul>
);
export default async function Investors() {
  const sql = await ready(),
    now = await appNow(sql),
    flows = (await lists(sql, now, ["market:flows"]))["market:flows"]?.value,
    company = await known(
      sql,
      now,
      [...(flows?.into ?? []), ...(flows?.out ?? [])].map((x) => x.symbol),
    );
  return (
    <div className="space-y-6">
      <Top title="What are the big investors buying?">
        Pension funds, banks and hedge funds that manage over $100 million must tell the public what they own, four times a year.
        {flows ? ` These are the changes up to ${plainDay(flows.quarter)}.` : ""}
      </Top>
      <Guide
        items={[
          ["This is old news", "Investors report up to 45 days after the quarter ends. They may have sold again since then."],
          ["Most of it is automatic", "Large funds buy whatever is in an index. A big number does not mean somebody clever likes the company."],
          ["What is worth a look", "Many investors buying something for the first time, or hedge funds going the other way than everybody else."],
          ["What not to do", "Do not copy these trades. Use them to find companies to read about. They never change this app’s scores."],
        ]}
      />
      {flows ? (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <Section title="Most money in" about="The five largest. The free plan shows no more.">
            <List list={flows.into} company={company} />
          </Section>
          <Section title="Most money out" about="The five largest the other way.">
            <List list={flows.out} company={company} />
          </Section>
        </div>
      ) : (
        <Section title="Nothing here yet">
          <Waiting when="The list is read once a week, on a trading day after 11 AM Eastern." />
        </Section>
      )}
      <Credit />
    </div>
  );
}
