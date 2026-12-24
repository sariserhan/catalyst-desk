import { bootstrap } from "./stats";
import { addDays, etDate, sessionsBetween } from "./time";
/** A rule change is judged on sessions that had not happened when it was made. */
export const TEST_SESSIONS = 20;
/** The last ideas in the period still need three sessions before their return exists. */
const SETTLE = 3;
export interface Trial {
  id: string;
  previous: string;
  from: Date;
  to: Date;
  opensAt: Date;
  status: "sealed" | "opened" | "cut short" | "complete";
}
/** The first version has nothing to be compared with. Every later one gets its own unseen period, ended early by the next change. */
export function trials(configs: { id: string; created_at: Date }[], now: Date, opened: ReadonlySet<string>): Trial[] {
  const xs = [...configs].sort((a, b) => Number(a.id) - Number(b.id));
  return xs.slice(1).map((c, i) => {
    const day = etDate(c.created_at),
      ahead = sessionsBetween(day, addDays(day, 60)).filter((s) => s.openAt > c.created_at),
      to = ahead[TEST_SESSIONS - 1]!.closeAt,
      next = xs[i + 2]?.created_at;
    return {
      id: String(c.id),
      previous: String(xs[i]!.id),
      from: ahead[0]!.openAt,
      to,
      opensAt: ahead[TEST_SESSIONS + SETTLE - 1]!.closeAt,
      status: next && next < to ? "cut short" : opened.has(String(c.id)) ? "opened" : now < ahead[TEST_SESSIONS + SETTLE - 1]!.closeAt ? "sealed" : "complete",
    };
  });
}
export interface Pick {
  config: string;
  at: Date;
  /** Three-session return beyond SPY. */
  excess: number | null;
}
const side = (xs: Pick[]) => {
  const v = xs.flatMap((x) => (x.excess === null ? [] : [{ value: x.excess, group: etDate(x.at) }]));
  return { n: v.length, mean: v.length ? v.reduce((a, x) => a + x.value, 0) / v.length : null, band: bootstrap(v) };
};
/** Compares the ideas each version let through. Overlapping ranges or a small sample settle nothing. */
export function judge(t: Trial, picks: Pick[]) {
  const now = side(picks.filter((p) => p.config === t.id && p.at >= t.from && p.at <= t.to)),
    before = side(picks.filter((p) => p.config === t.previous && p.at < t.from)),
    enough = now.n >= 30 && before.n >= 30 && now.band && before.band;
  return {
    now,
    before,
    verdict:
      t.status === "sealed"
        ? "Sealed"
        : t.status === "cut short"
          ? "No result. Another change ended the test"
          : !enough
            ? "Inconclusive. Too few ideas"
            : now.band!.low > before.band!.high
              ? "Better than the version before"
              : now.band!.high < before.band!.low
                ? "Worse than the version before"
                : "Inconclusive. The ranges overlap",
  };
}
