import { median } from "./measures";
export interface Trade {
  realized: number;
  cost: number;
  session: string;
}
export function summarize(trades: Trade[]) {
  const n = trades.length,
    wins = trades.filter((t) => t.realized > 0),
    losses = trades.filter((t) => t.realized <= 0),
    avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null),
    ret = trades.map((t) => t.realized / t.cost);
  return {
    n,
    total: trades.reduce((a, t) => a + t.realized, 0),
    expectancy: avg(trades.map((t) => t.realized)),
    medianReturn: median(ret),
    winRate: n ? wins.length / n : null,
    avgWin: avg(wins.map((t) => t.realized)),
    avgLoss: avg(losses.map((t) => t.realized)),
  };
}
export function drawdown(equity: number[]): number {
  let peak = -Infinity,
    worst = 0;
  for (const e of equity) {
    peak = Math.max(peak, e);
    worst = Math.min(worst, e / peak - 1);
  }
  return worst;
}
/** Resamples whole sessions, not single trades, because trades on one day are related. Fixed seed. */
export function bootstrap(xs: { value: number; group: string }[], rounds = 1000): { low: number; high: number } | null {
  const groups = [...Map.groupBy(xs, (x) => x.group).values()];
  if (xs.length < 10 || groups.length < 5) return null;
  let s = 42;
  const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296,
    means: number[] = [];
  for (let i = 0; i < rounds; i++) {
    let sum = 0,
      n = 0;
    for (let j = 0; j < groups.length; j++)
      for (const x of groups[Math.floor(r() * groups.length)]!) {
        sum += x.value;
        n++;
      }
    means.push(sum / n);
  }
  means.sort((a, b) => a - b);
  return { low: means[Math.floor(rounds * 0.05)]!, high: means[Math.floor(rounds * 0.95)]! };
}
