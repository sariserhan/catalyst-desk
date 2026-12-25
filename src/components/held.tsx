import Link from "next/link";
import { ago, dateTime, pct, usd } from "./format";
import { Tag } from "./ui";
export function Held({ p, q, now }: { p: any; q: { bid: number | null; ask: number | null; at: Date } | null; now: Date }) {
  const pending = p.status === "pending",
    pnl = q?.bid && p.entry ? (q.bid - p.entry) * p.shares : null;
  return (
    <section aria-label="Your position" className={`rounded-md border p-4 ${p.risk_state === "exit_review" ? "border-bad bg-bad-wash" : "bg-raised"}`}>
      <div className="flex flex-wrap items-center gap-2">
        {pending ? (
          <Tag tone="open">Waiting to fill</Tag>
        ) : p.status === "exit_pending" ? (
          <Tag tone="bad">Exit pending, no tradable price</Tag>
        ) : p.risk_state === "exit_review" ? (
          <Tag tone="bad">Review your exit now</Tag>
        ) : p.risk_state === "review" ? (
          <Tag tone="open">Review</Tag>
        ) : (
          <Tag tone="good">Hold</Tag>
        )}
        <span className="text-sm text-soft">{p.kind === "manual" ? "Recorded by you" : "Paper position"}</span>
      </div>
      <p className="mt-2 text-lg font-semibold">
        {p.symbol}: {p.shares} shares {pending ? "requested" : `at ${usd(p.entry)}`}
      </p>
      <p className="text-sm">
        {pending ? (
          `Can fill from ${dateTime(p.order_row?.eligible_at)}, expires ${dateTime(p.order_row?.expires_at)}.`
        ) : (
          <>
            {pnl === null ? (
              "Current value unavailable."
            ) : (
              <>
                Now {usd(q!.bid)} if you sold (bid), {pnl >= 0 ? "up" : "down"} {usd(Math.abs(pnl))} ({pct(q!.bid! / p.entry - 1)}), priced {ago(q!.at, now)}.
              </>
            )}{" "}
            {p.plan?.stop ? `Get out if it falls to ${usd(p.plan.stop)}.` : ""} {p.plan?.target ? `Take profit at ${usd(p.plan.target)}.` : ""}
          </>
        )}
      </p>
      <Link href="/position" className="btn mt-3">
        Open position
      </Link>
    </section>
  );
}
