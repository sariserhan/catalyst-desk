import { median } from "./measures";
import { bootstrap } from "./stats";

export interface DayReturn {
  session: string;
  value: number;
}
/** Uses only sessions where both arms were measured, and resamples whole sessions. */
export function paired(a: DayReturn[], b: DayReturn[]): { n: number; mean: number | null; band: { low: number; high: number } | null } {
  const other = new Map(b.map((x) => [x.session, x.value])),
    diffs = a.filter((x) => other.has(x.session)).map((x) => ({ value: x.value - other.get(x.session)!, group: x.session }));
  return { n: diffs.length, mean: diffs.length ? diffs.reduce((s, d) => s + d.value, 0) / diffs.length : null, band: bootstrap(diffs) };
}
/** Session returns from the last mark of each session. The first session has no earlier close to compare with. */
export function sessionReturns(marks: { session: string; equity: number }[]): DayReturn[] {
  const last = [...new Map(marks.map((m) => [m.session, m.equity]))];
  return last.slice(1).map(([session, equity], i) => ({ session, value: equity / last[i]![1] - 1 }));
}
export const turnover = (bought: number, sold: number, equities: number[]) =>
  equities.length ? (bought + sold) / (equities.reduce((a, b) => a + b, 0) / equities.length) : null;
export function group<T extends { ret: number | null; spy: number | null; sector: number | null }>(rows: T[], key: (r: T) => string) {
  const mean = (xs: (number | null)[]) => {
    const g = xs.filter((x): x is number => x !== null);
    return g.length ? g.reduce((a, b) => a + b, 0) / g.length : null;
  };
  return [...Map.groupBy(rows, key)]
    .map(([k, xs]) => {
      const scored = xs.filter((x) => x.ret !== null);
      return {
        k,
        n: xs.length,
        scored: scored.length,
        ret: mean(scored.map((x) => x.ret)),
        median: median(scored.map((x) => x.ret!)),
        spy: mean(scored.map((x) => (x.spy === null ? null : x.ret! - x.spy))),
        sector: mean(scored.map((x) => (x.sector === null ? null : x.ret! - x.sector))),
      };
    })
    .sort((a, b) => b.n - a.n);
}
