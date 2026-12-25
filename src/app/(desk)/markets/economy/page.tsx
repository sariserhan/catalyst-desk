import type { Metadata } from "next";
import { dateTime, pct, plainDay, shortDay } from "@/components/format";
import { Top, Trend, Waiting } from "@/components/market";
import { Credit, MoodTag } from "@/components/talk";
import { Guide, Out, Section } from "@/components/ui";
import { yearly } from "@/domain/market";
import { moodFrom } from "@/domain/talk";
import { ready } from "@/server/db";
import { fedNews, lists } from "@/server/market";
import { appNow } from "@/server/queries";
export const metadata: Metadata = { title: "Economy" };
const month = (x: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" }).format(new Date(`${x}-01T00:00:00Z`));
const Big = ({ value, children }: { value: string; children: React.ReactNode }) => (
  <p className="mb-4">
    <span className="text-3xl font-semibold tracking-tight">{value}</span> <span className="text-sm text-soft">{children}</span>
  </p>
);
export default async function Economy() {
  const sql = await ready(),
    now = await appNow(sql),
    [l, news] = await Promise.all([lists(sql, now, ["economy:rates", "economy:prices", "economy:jobless", "economy:fed"]), fedNews(sql, now)]),
    rates = l["economy:rates"]?.value ?? [],
    rate = rates.at(-1),
    living = yearly(l["economy:prices"]?.value ?? []),
    jobless = (l["economy:jobless"]?.value ?? []).slice(0, 24),
    fed = l["economy:fed"]?.value;
  return (
    <div className="space-y-6">
      <Top title="How is the economy doing?">
        A few numbers move every stock at once. You do not need to predict them. It helps to know which way they are going.
      </Top>
      <Guide
        items={[
          ["Interest rates", "When safe government loans pay more, risky shares look less attractive. Young companies with little profit suffer most."],
          ["Rising prices", "If prices rise fast, the central bank raises interest rates to slow them down. Shares usually dislike that."],
          ["Unemployment", "Low is good for shops and banks. A sudden rise often comes with a weaker economy."],
          ["The odd part", "Good news for people can be bad news for shares, because it can keep interest rates high."],
        ]}
      />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Section title="Interest on a 10-year US government loan" about="The most watched interest rate in the world. House loans follow it.">
          {rate ? (
            <>
              <Big value={`${rate.ten.toFixed(2)}%`}>on {plainDay(rate.date)}</Big>
              <Trend unit="%" label="10-year interest rate by day" points={rates.map((r) => ({ at: shortDay(r.date), value: r.ten }))} />
              <p className="mt-4 text-sm text-soft">
                Loans for two years pay {rate.two.toFixed(2)}% and for three months {rate.short.toFixed(2)}%.{" "}
                {rate.short > rate.ten
                  ? "Short loans pay more than long ones. That is unusual, and has often come before a weak economy."
                  : "Long loans pay more than short ones, which is normal."}
              </p>
            </>
          ) : (
            <Waiting when="The Treasury publishes these once each trading day." />
          )}
        </Section>
        <Section title="How fast prices rise" about="What people pay for daily life, compared with the same month a year before.">
          {living.length ? (
            <>
              <Big value={pct(living[0]!.change)}>in {month(living[0]!.month)}. The central bank aims for about 2%</Big>
              <Trend
                unit="%"
                label="Yearly change in consumer prices by month"
                points={living
                  .slice(0, 24)
                  .toReversed()
                  .map((x) => ({ at: month(x.month), value: x.change * 100 }))}
              />
            </>
          ) : (
            <Waiting when="The Bureau of Labor Statistics publishes this once a month." />
          )}
        </Section>
        <Section title="People looking for work" about="The share of people who want a job and have none.">
          {jobless.length ? (
            <>
              <Big value={`${jobless[0]!.value.toFixed(1)}%`}>in {month(jobless[0]!.month)}</Big>
              <Trend unit="%" label="Unemployment by month" points={jobless.toReversed().map((x) => ({ at: month(x.month), value: x.value }))} />
            </>
          ) : (
            <Waiting when="The Bureau of Labor Statistics publishes this once a month." />
          )}
        </Section>
        <Section title="The central bank" about="The Federal Reserve sets the interest rate every other rate follows. A surprise from it moves everything.">
          {fed && (
            <p className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              How people talk about it: <MoodTag mood={moodFrom(fed.value)} />
              <span className="text-soft">week of {shortDay(fed.week)}</span>
            </p>
          )}
          {news.length ? (
            <ul className="divide-y divide-rule text-sm">
              {news.map((n, i) => (
                <li key={i} className="py-2">
                  <Out href={n.url}>{n.title}</Out>
                  <span className="block text-soft">{dateTime(n.at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">No announcements collected yet.</p>
          )}
        </Section>
      </div>
      <p className="text-xs text-soft">
        Interest rates by the US Treasury, prices and jobs by the US Bureau of Labor Statistics, announcements by the Federal Reserve.
      </p>
      <Credit />
    </div>
  );
}
