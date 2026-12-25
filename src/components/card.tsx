import Link from "next/link";
import { paperOpen, watch } from "@/server/actions";
import type { Card } from "@/server/queries";
import { narrate } from "@/domain/narrate";
import { ActionForm } from "./client";
import { ago, dateTime, pct, STAGE, STATE, time, usd } from "./format";
import { Facts, Foreign, FOREIGN, Guide, Points, StageTag, StateTag } from "./ui";
export const story = (c: Card) =>
  narrate({
    symbol: c.symbol,
    state: c.state,
    stage: c.stage,
    blockers: c.blockers,
    components: [...c.components.catalyst, ...c.components.opportunity],
    plan: c.plan,
  });
export const moved = (c: Card) => (c.inputs.baseline && c.ask ? c.ask / c.inputs.baseline.price - 1 : null);
export const feed = (f: string | null) => (f === "sim" ? "simulated" : f === "iex" ? "IEX only" : (f ?? ""));
export function Watch({ c }: { c: Card }) {
  return (
    <ActionForm action={watch} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="instrument" value={c.instrument_id} />
      <input type="hidden" name="on" value={c.pinned ? "0" : "1"} />
      <button className="btn">{c.pinned ? "Unpin" : "Watch"}</button>
    </ActionForm>
  );
}
export function PaperPreview({ c, now }: { c: Card; now: Date }) {
  const p = c.plan,
    old = !c.quote_at || +now - +c.quote_at > 90_000;
  if (c.state !== "paper_candidate" || !p) return null;
  return (
    <details className="rounded-md border p-3">
      <summary className="font-medium">Preview paper trade</summary>
      <div className="mt-3 space-y-3">
        <p className="max-w-prose text-sm text-soft">
          A paper trade is practice with pretend money. No real order is ever sent. Look at planned risk first: it is what you would lose if the idea fails.
        </p>
        <Facts
          items={[
            ["Shares", `${p.shares}, limited by ${p.limitedBy}`],
            ["Expected entry", `${usd(p.entry)} after slippage`],
            ["Highest entry", usd(p.maxEntry)],
            ["Get out if it falls to", usd(p.stop)],
            ["Take profit at", `${usd(p.target)}${p.targetBasis === "scenario" ? " (assumption, no prior high)" : ""}`],
            ["Planned risk", `${usd(p.netRisk)}. A gap can lose more`],
            ["Planned reward", `${usd(p.netReward)}, ${p.ratio.toFixed(2)} times the risk`],
          ]}
        />
        {old ? (
          <p className="text-sm text-open">This price is too old to act on. {`It was taken ${ago(c.quote_at, now)}.`}</p>
        ) : (
          <ActionForm action={paperOpen} className="space-y-2">
            <input type="hidden" name="event" value={c.event_id} />
            <button className="btn btn-main">Open paper position</button>
            <p className="text-sm text-soft">
              Every rule is checked again. It fills only at a price seen at least a minute from now, or expires in 10 minutes.
            </p>
          </ActionForm>
        )}
      </div>
    </details>
  );
}
export function Lead({ c, children }: { c: Card; children?: React.ReactNode }) {
  const n = story(c),
    m = moved(c);
  return (
    <article className="card">
      <div className="flex flex-wrap items-center gap-2">
        <StateTag state={c.state} />
        <StageTag stage={c.stage} />
        {c.foreign && <Foreign />}
      </div>
      <h1 className="mt-2">{n.headline}</h1>
      <p className="mt-1">
        <Link className="link" href={`/event/${c.event_id}`}>
          {c.title}
        </Link>
      </p>
      <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1 border-y py-2 text-sm">
        <span>
          <strong className="text-lg font-semibold">{c.symbol}</strong> {c.issuer}
        </span>
        <span>
          <strong className="text-lg font-semibold">{usd(c.ask)}</strong> to buy now (ask), {time(c.quote_at)} ({feed(c.quote_feed)})
        </span>
        <span>{m === null ? "Move since the news: unavailable" : `${pct(m)} since the news`}</span>
        <span className="text-soft">
          Published {c.first_public_at ? dateTime(c.first_public_at) : "at an unknown time"}, seen {time(c.first_detected_at)}
        </span>
      </div>
      <div className="note mt-4">
        <p>
          <strong className="font-semibold">In plain words. </strong>
          {STATE[c.state]?.plain}
        </p>
        <p className="mt-1">
          The news is marked {(STAGE[c.stage]?.label ?? c.stage).toLowerCase()}, meaning {STAGE[c.stage]?.plain}.{" "}
          <strong className="font-semibold">What to do: {STATE[c.state]?.next.toLowerCase()}.</strong>
        </p>
        {c.foreign && <p className="mt-1">{FOREIGN}</p>}
      </div>
      {children}
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <div>
          <h2 className="mb-1.5">What supports it</h2>
          <Points items={n.bull} tone="good" empty="Nothing earns full credit yet." />
        </div>
        <div>
          <h2 className="mb-1.5">What argues against it</h2>
          {n.bear.length > 0 && <Points items={n.bear} tone="bad" empty="" />}
          {(n.limits.length > 0 || !n.bear.length) && <Points items={n.limits.length ? n.limits : [n.counter]} tone="open" empty="" />}
        </div>
      </div>
      <div className="mt-4">
        <Facts
          items={[
            ["Give up on it if", n.invalidation],
            ["Still unknown", n.unknown.join("; ") || "Nothing scored as unknown"],
            ["Checked again", c.recheck_at ? dateTime(c.recheck_at) : "On the next new fact or price check"],
          ]}
        />
      </div>
    </article>
  );
}
export function Scores({ c }: { c: Card }) {
  return (
    <div className="space-y-5">
      <Guide
        items={[
          ["Catalyst score", "How strong the news is. Is it important, is the source trustworthy, is it new?"],
          ["Opportunity score", "How good the timing is. Is there room left to rise, and is the possible loss small and clear?"],
          ["What is a good score", "Both need to reach the minimum, normally 70 of 100. One high score cannot make up for a low one."],
          ["What to look for", "Rows with few points are the weak spots. Unknown means the app could not find out, so it gives no points."],
        ]}
      />
      {(
        [
          ["Catalyst", c.cs, c.cc, c.components.catalyst],
          ["Opportunity", c.os, c.oc, c.components.opportunity],
        ] as const
      ).map(([name, score, cover, parts]) => (
        <div key={name}>
          <h3>
            {name}: {score} of 100, from {cover}% of the evidence
          </h3>
          <div className="scroll" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th>Part</th>
                  <th>Points</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {parts.map((p) => (
                  <tr key={p.key}>
                    <td>{p.label}</td>
                    <td className="whitespace-nowrap">{p.credit === null ? "Unknown" : `${p.credit * p.weight} of ${p.weight}`}</td>
                    <td>{p.rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <p className="text-sm text-soft">Scores order what to look at. They are not chances of profit. Unknown parts earn nothing.</p>
    </div>
  );
}
