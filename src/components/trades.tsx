import Link from "next/link";
import { daysBetween, type Act, type CongressTrade } from "@/domain/trades";
import type { InsiderTrade } from "@/providers/sentisense";
import type { Filing } from "@/server/talk";
import { big, dateTime, shortDay } from "./format";
import { Out, Tag } from "./ui";
export const money = (x: number) => `$${big(x)}`;
const ACT: Record<Act, { label: string; tone: "good" | "bad" | "plain" }> = {
  buy: { label: "Bought", tone: "good" },
  sell: { label: "Sold", tone: "bad" },
  tax: { label: "Kept back for tax", tone: "plain" },
  options: { label: "Turned options into shares", tone: "plain" },
  gift: { label: "Gave away", tone: "plain" },
  grant: { label: "Paid in shares", tone: "plain" },
  other: { label: "Other change", tone: "plain" },
};
export const ActTag = ({ act }: { act: Act }) => <Tag tone={ACT[act].tone}>{ACT[act].label}</Tag>;
/** Members report a range, never the exact amount. */
const range = (t: CongressTrade) => (t.low === null ? "Amount not given" : t.high === null ? `Over ${money(t.low)}` : `${money(t.low)} to ${money(t.high)}`);
export const CongressList = ({ list, names }: { list: CongressTrade[]; names?: Map<string, { name: string }> }) => (
  <ul className="divide-y divide-rule">
    {list.map((t, i) => (
      <li key={i} className="py-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <ActTag act={t.side} />
          {names ? (
            <Link href={`/talk/${encodeURIComponent(t.symbol)}`} prefetch={false} className="min-w-0 hover:underline">
              <span className="font-semibold">{t.symbol}</span> <span className="text-sm text-soft">{names.get(t.symbol)?.name}</span>
            </Link>
          ) : null}
          <span className="text-sm sm:ml-auto">{range(t)}</span>
        </div>
        <p className="mt-1 text-sm text-soft">
          {t.who}
          {t.seat ? ` (${t.seat})` : ""}
          {t.owner ? `, account: ${t.owner.toLowerCase()}` : ""}. Traded {shortDay(t.traded)}, made public {daysBetween(t.traded, t.told)} days later.
        </p>
      </li>
    ))}
  </ul>
);
export const InsiderList = ({ list }: { list: InsiderTrade[] }) => (
  <ul className="divide-y divide-rule">
    {list.map((t, i) => (
      <li key={i} className="py-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <ActTag act={t.act} />
          {t.planned && <Tag>Planned long before</Tag>}
          <span className="text-sm sm:ml-auto">
            {big(t.shares)} shares{t.value ? `, ${money(t.value)}` : ""}
          </span>
        </div>
        <p className="mt-1 text-sm text-soft">
          {t.who}
          {t.title ? `, ${t.title}` : ""}. {shortDay(t.on)}
        </p>
      </li>
    ))}
  </ul>
);
export const Filings = ({ list, symbol }: { list: Filing[]; symbol?: boolean }) => (
  <ul className="divide-y divide-rule text-sm">
    {list.map((f, i) => (
      <li key={i} className="flex flex-wrap justify-between gap-x-3 py-2">
        <span className="min-w-0">
          {symbol && <strong className="font-semibold">{f.symbol} </strong>}
          <Out href={f.url}>{f.title}</Out>
        </span>
        <span className="text-soft">{dateTime(f.at)}</span>
      </li>
    ))}
  </ul>
);
