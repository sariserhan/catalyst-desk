import { addDays } from "./time";
/** What a company earned per share against what analysts expected. */
export interface Result {
  symbol: string;
  name: string;
  date: string;
  when: "before" | "after" | null;
  quarter: string | null;
  expected: number;
  actual: number;
}
export type Verdict = "Beat" | "Miss" | "In line";
export interface Judged extends Result {
  verdict: Verdict;
  /** Share of the expected figure. Null when the expected figure is too near zero, or on the other side of it, for a percentage to mean anything. */
  by: number | null;
  /** True when a second source compares with a different forecast and comes to the opposite answer. */
  disputed: boolean;
}
export function judge(r: Pick<Result, "expected" | "actual">): { verdict: Verdict; by: number | null } {
  const gap = r.actual - r.expected,
    cross = r.expected * r.actual < 0,
    by = Math.abs(r.expected) < 0.01 || cross ? null : gap / Math.abs(r.expected);
  // A rounded cent either way on a small figure is still a beat or a miss. Only the same figure is in line.
  return { verdict: Math.abs(gap) < 0.0005 ? "In line" : gap > 0 ? "Beat" : "Miss", by: by !== null && Math.abs(by) > 5 ? null : by };
}
/** The first list wins. The second fills in companies the first does not have, and shows where the two disagree. */
export function mergeResults(first: Result[], second: Result[]): Judged[] {
  const near = (a: Result, b: Result) => a.symbol === b.symbol && Math.abs(Date.parse(a.date) - Date.parse(b.date)) <= 7 * 86_400_000,
    out = first.map((r): Judged => {
      const other = second.find((x) => near(r, x)),
        mine = judge(r),
        theirs = other && judge(other).verdict;
      return {
        ...r,
        ...mine,
        name: r.name || other?.name || "",
        when: r.when ?? other?.when ?? null,
        disputed: !!theirs && theirs !== mine.verdict && theirs !== "In line" && mine.verdict !== "In line",
      };
    });
  return [...out, ...second.filter((x) => !first.some((r) => near(r, x))).map((r): Judged => ({ ...r, ...judge(r), disputed: false }))].sort(
    (a, b) => b.date.localeCompare(a.date) || a.symbol.localeCompare(b.symbol),
  );
}
/** New readings replace old ones for the same report. Three weeks are kept. */
export function gatherResults(old: Result[], fresh: Result[], today: string): Result[] {
  const from = addDays(today, -21),
    all = new Map([...old, ...fresh].map((r) => [`${r.symbol} ${r.date}`, r]));
  return [...all.values()].filter((r) => r.date >= from && r.date <= today).sort((a, b) => b.date.localeCompare(a.date) || a.symbol.localeCompare(b.symbol));
}
/**
 * How the price answered: from the last close before the report to the first close after it. Closes must be sorted by day.
 * Null while that first close has not happened, or when the time of day is unknown, because then the right day is unknown too.
 */
export function reaction(r: Pick<Result, "date" | "when">, closes: { day: string; close: number }[]): number | null {
  if (!r.when) return null;
  const i = r.when === "before" ? closes.findIndex((c) => c.day >= r.date) : closes.findIndex((c) => c.day > r.date),
    was = closes[i - 1];
  if (i < 1 || !was || (r.when === "after" && was.day < addDays(r.date, -4)) || closes[i]!.day > addDays(r.date, 5)) return null;
  return closes[i]!.close / was.close - 1;
}
/** Monday of the week that holds this day. On a weekend, the week to come. */
export function weekOf(today: string, ahead = 0): string[] {
  const d = new Date(`${today}T00:00:00Z`).getUTCDay(),
    monday = addDays(today, (d === 0 ? 1 : d === 6 ? 2 : 1 - d) + ahead * 7);
  return [0, 1, 2, 3, 4].map((n) => addDays(monday, n));
}
