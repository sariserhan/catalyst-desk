import type { Metadata } from "next";
import Link from "next/link";
import { dateTime, shortDay } from "@/components/format";
import { More } from "@/components/market";
import { Credit } from "@/components/talk";
import { CongressList, Filings, money } from "@/components/trades";
import { Guide, Section, Tag } from "@/components/ui";
import type { InsiderTotal } from "@/providers/sentisense";
import { ready } from "@/server/db";
import { appNow } from "@/server/queries";
import { tradesPage, type TradesPage } from "@/server/talk";
export const metadata: Metadata = { title: "Insiders" };
const Name = ({ symbol, company }: { symbol: string; company: TradesPage["company"] }) => {
  const c = company.get(symbol),
    text = (
      <>
        <span className="font-semibold">{symbol}</span> <span className="text-sm text-soft">{c?.name}</span>
      </>
    );
  return c ? (
    <Link href={`/talk/${encodeURIComponent(symbol)}`} prefetch={false} className="min-w-0 truncate hover:underline">
      {text}
    </Link>
  ) : (
    <span>{text}</span>
  );
};
/** This app's own part: whether it also holds news about the company. */
const News = ({ symbol, company }: { symbol: string; company: TradesPage["company"] }) => {
  const s = company.get(symbol)?.story;
  return s ? (
    <p className="mt-1 truncate text-sm">
      <span className="text-soft">{s.stage === "confirmed" ? "Confirmed news: " : "Unproven story: "}</span>
      <Link className="link" href={`/event/${s.id}`} prefetch={false}>
        {s.title}
      </Link>
    </p>
  ) : null;
};
const Totals = ({ title, list, company }: { title: string; list: InsiderTotal[]; company: TradesPage["company"] }) => (
  <div className="min-w-0">
    <h3 className="mb-1">{title}</h3>
    {list.length ? (
      <ul className="divide-y divide-rule">
        {list.map((x) => (
          <li key={x.symbol} className="py-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <Name symbol={x.symbol} company={company} />
              <strong className="font-semibold">{money(x.value)}</strong>
            </div>
            <p className="mt-1 text-sm text-soft">
              {x.people === 1 ? x.who : `${x.people} people, latest ${x.who}`}, last on {shortDay(x.last)}
            </p>
            <div className="mt-1">
              <Tag tone="plain">{x.runs ? "Helps run the company" : "Large owner or investor"}</Tag>
            </div>
            <News symbol={x.symbol} company={company} />
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-soft">None in this list.</p>
    )}
  </div>
);
export default async function Trades() {
  const sql = await ready(),
    now = await appNow(sql),
    p = await tradesPage(sql, now);
  return (
    <div className="space-y-6">
      <div>
        <h1>What insiders and Congress are trading</h1>
        <p className="mt-1 max-w-prose text-soft">
          People who run a company, or own a large part of it, must report their trades. So must members of Congress. Here are the latest reports.
          {p.at ? ` Read ${dateTime(p.at)}.` : ""}
        </p>
      </div>
      <Guide
        items={[
          [
            "Buying says more than selling",
            "An insider who buys with their own money expects the price to rise. Insiders sell for many reasons: a house, taxes, or a plan made months ago.",
          ],
          [
            "Several buyers beat one",
            "When three or more people inside a company buy in the same month, it is harder to call it chance. It still does not mean the price will rise.",
          ],
          [
            "Congress reports come late",
            "Members have up to 45 days to tell the public. The price may have moved long before you read it here. They report a range, not the exact amount.",
          ],
          [
            "What not to do",
            "Do not copy a trade because somebody important made it. You do not know why they did it or when they will sell. These lists never change this app’s scores.",
          ],
        ]}
      />
      {!p.at && (
        <Section title="Nothing has been read yet">
          <p className="max-w-prose text-sm text-soft">
            The lists arrive once each trading day, after 9 AM Eastern, and need a free SentiSense key.{" "}
            <Link className="link" href="/settings">
              See the sources
            </Link>
          </p>
        </Section>
      )}
      {p.together.length > 0 && (
        <Section
          title="Where are several insiders buying?"
          about="Companies where a group of insiders bought shares in the last 30 days. This is the strongest sign on this page."
        >
          <ul className="divide-y divide-rule">
            {p.together.map((x) => (
              <li key={x.symbol} className="py-2.5">
                <div className="flex items-baseline justify-between gap-3">
                  <Name symbol={x.symbol} company={p.company} />
                  <span className="whitespace-nowrap">
                    <strong className="font-semibold">{x.people} buyers</strong> <span className="text-sm text-soft">{money(x.value)}</span>
                  </span>
                </div>
                <p className="mt-1 text-sm text-soft">
                  From {shortDay(x.first)} to {shortDay(x.last)}
                </p>
                <News symbol={x.symbol} company={p.company} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {p.buys.length + p.sells.length > 0 && (
        <Section title="Who made the biggest trades?" about="The five largest totals each way in the last 30 days. The free plan shows no more than that.">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
            <Totals title="Bought" list={p.buys} company={p.company} />
            <Totals title="Sold" list={p.sells} company={p.company} />
          </div>
        </Section>
      )}
      {p.congress.length > 0 && (
        <Section
          title="What is Congress trading?"
          about="The newest reports first. The free plan gives five a day, and this app keeps them for 90 days, so the list grows but is never complete."
          aside={`${p.congress.length} trade${p.congress.length === 1 ? "" : "s"}`}
        >
          <CongressList list={p.congress.slice(0, 6)} names={p.company} />
          <More href="/trades/congress">All reports from Congress</More>
        </Section>
      )}
      <Section
        title="Which purchases did this app read itself?"
        about="Official forms from the SEC, for the companies this app follows. Only shares bought on the open market are listed."
      >
        {p.filings.length ? (
          <Filings list={p.filings} symbol />
        ) : (
          <p className="text-sm text-soft">None found so far. The app began reading these forms on December 24, 2026.</p>
        )}
      </Section>
      <Credit />
    </div>
  );
}
