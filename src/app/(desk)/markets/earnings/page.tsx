import type { Metadata } from "next";
import { day } from "@/components/format";
import { Company, Top } from "@/components/market";
import { money } from "@/components/trades";
import { Guide, Section } from "@/components/ui";
import { ready } from "@/server/db";
import { reports } from "@/server/market";
import { appNow } from "@/server/queries";
export const metadata: Metadata = { title: "Earnings" };
const PER_DAY = 12;
export default async function Earnings() {
  const sql = await ready(),
    now = await appNow(sql),
    list = await reports(sql, now, 35, PER_DAY),
    days = [...Map.groupBy(list, (r) => r.on_date)];
  return (
    <div className="space-y-6">
      <Top title="Who reports results soon?">
        Four times a year a company says how much it sold and earned. That day its price often jumps or drops. Here are the next five weeks.
      </Top>
      <Guide
        items={[
          [
            "Why the date matters",
            "Holding a stock through its results is a coin toss with large stakes. Good results can still make the price fall if people hoped for more.",
          ],
          [
            "Before or after the market",
            "Most companies report while the market is closed, so the price jumps at the next opening and you cannot get out in between.",
          ],
          ["Expected dates", "Dates come from a data service and can move. The company’s own website has the final word."],
          ["What this app does", "It treats these days as risky and will not call a stock a candidate just before its results."],
        ]}
      />
      {days.length ? (
        <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2 xl:grid-cols-3">
          {days.map(([date, rows]) => (
            <Section key={date} title={day(`${date}T17:00:00Z`)} aside={rows.length === PER_DAY ? `${PER_DAY} largest` : undefined}>
              <ul className="divide-y divide-rule">
                {rows.map((r) => {
                  const when = /before the market/i.test(r.title) ? "Before opening" : /after the market/i.test(r.title) ? "After closing" : null;
                  return (
                    <li key={r.symbol} className="py-2">
                      <div className="flex items-baseline justify-between gap-3">
                        <Company symbol={r.symbol} name={r.name} />
                        <span className="text-sm whitespace-nowrap text-soft">{r.cap ? money(r.cap) : ""}</span>
                      </div>
                      {when && <p className="text-sm text-soft">{when}</p>}
                    </li>
                  );
                })}
              </ul>
            </Section>
          ))}
        </div>
      ) : (
        <Section title="No dates known">
          <p className="text-sm text-soft">No company this app knows has a results date in the next five weeks.</p>
        </Section>
      )}
      <p className="text-xs text-soft">Dates by Finnhub. The dollar figure is what the whole company is worth.</p>
    </div>
  );
}
