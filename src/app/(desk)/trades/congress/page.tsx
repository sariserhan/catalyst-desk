import type { Metadata } from "next";
import { dateTime } from "@/components/format";
import { Top, Waiting } from "@/components/market";
import { Credit } from "@/components/talk";
import { CongressList } from "@/components/trades";
import { Guide, Section } from "@/components/ui";
import { ready } from "@/server/db";
import { known, lists } from "@/server/market";
import { appNow } from "@/server/queries";
export const metadata: Metadata = { title: "Congress" };
export default async function Congress() {
  const sql = await ready(),
    now = await appNow(sql),
    kept = (await lists(sql, now, ["trades:congress"]))["trades:congress"],
    list = kept?.value ?? [],
    company = await known(
      sql,
      now,
      list.map((x) => x.symbol),
    ),
    counts = [...Map.groupBy(list, (x) => x.symbol)].filter(([, l]) => new Set(l.map((x) => x.who)).size > 1);
  return (
    <div className="space-y-6">
      <Top title="What is Congress trading?">
        Members of Congress must tell the public when they or their family buy or sell shares.{kept ? ` Read ${dateTime(kept.at)}.` : ""}
      </Top>
      <Guide
        items={[
          ["It comes late", "Members have up to 45 days. Each line says how many days passed before the public knew."],
          ["Ranges, not amounts", "The law only asks for a range, such as $1,000 to $15,000."],
          ["What stands out", "Several members trading the same company, or a trade in an industry the member makes laws about."],
          ["What not to do", "Do not copy them. Many of these trades are made by advisers, and the price has often moved since."],
        ]}
      />
      {counts.length > 0 && (
        <Section title="More than one member traded these">
          <p>{counts.map(([s, l]) => `${s} (${new Set(l.map((x) => x.who)).size} members)`).join(", ")}</p>
        </Section>
      )}
      <Section
        title="Newest reports"
        about="The free plan gives five a day, and this app keeps them for 90 days, so the list grows but is never complete."
        aside={list.length ? `${list.length} trade${list.length === 1 ? "" : "s"}` : undefined}
      >
        {list.length ? <CongressList list={list} names={company} /> : <Waiting when="The list arrives each trading day after 9 AM Eastern." />}
      </Section>
      <Credit />
    </div>
  );
}
