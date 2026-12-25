import Link from "next/link";
import { dateTime, pct, usd } from "@/components/format";
import { Section, StageTag, StateTag } from "@/components/ui";
import { etDate, etInstant } from "@/domain/time";
import { ready } from "@/server/db";
import { appNow, replay } from "@/server/queries";

const wall = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
/** Shows only what had been stored by the chosen moment. Later results are left out on purpose. */
export default async function Replay({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await searchParams,
    sql = await ready(),
    now = await appNow(sql);
  const asked =
    p.at && !Number.isNaN(Date.parse(p.at))
      ? new Date(p.at)
      : /^\d{4}-\d{2}-\d{2}$/.test(p.day ?? "") && /^\d{2}:\d{2}$/.test(p.time ?? "")
        ? etInstant(p.day!, +p.time!.slice(0, 2), +p.time!.slice(3))
        : now;
  const at = asked > now ? now : asked,
    r = await replay(sql, at),
    step = (d: Date | null, label: string) =>
      d && d <= now ? (
        <Link className="btn" href={`/results/replay?at=${encodeURIComponent(d.toISOString())}`}>
          {label}
        </Link>
      ) : (
        <span className="btn text-soft">{label} (none)</span>
      );
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm">
          <Link className="link" href="/results">
            Results
          </Link>
        </p>
        <h1>Replay: {dateTime(at)}</h1>
        <p className="mt-1 max-w-prose text-soft">
          Decisions exactly as recorded, with nothing learned later. A replay shows how the rules behave. It cannot show that they make money.
        </p>
      </div>
      <form className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          Date
          <input type="date" name="day" required defaultValue={etDate(at)} className="field" />
        </label>
        <label className="text-sm">
          Time, Eastern
          <input type="time" name="time" required defaultValue={wall(at)} className="field" />
        </label>
        <button className="btn btn-main">Go</button>
        {step(r.previous, "Earlier decision")}
        {step(r.next, "Later decision")}
      </form>
      <Section
        title="What the desk showed"
        about="Pick an old date and see what you would have seen then. Try to decide for yourself first, then open the event to see what happened."
        aside={`${r.rows.length} live developments`}
      >
        {r.rows.length ? (
          <ol className="divide-y">
            {r.rows.map((c) => (
              <li key={c.event_id} className="py-3">
                <p className="font-medium">
                  <Link className="link" href={`/event/${c.event_id}`}>
                    {c.symbol}: {c.title}
                  </Link>
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
                  <StateTag state={c.state} />
                  <StageTag stage={c.stage} />
                  <span>
                    Scores {c.cs} and {c.os}
                  </span>
                  <span>{c.ask ? `Ask ${usd(c.ask)}` : "No price then"}</span>
                  <span>{c.ask && c.baseline ? `${pct(c.ask / c.baseline - 1)} since release` : "Move unavailable"}</span>
                  <span>Decided {dateTime(c.decided_at)}</span>
                </p>
                {c.why && <p className="text-sm">{c.why}</p>}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-soft">Nothing had been recorded by this time.</p>
        )}
      </Section>
    </div>
  );
}
