/**
 * A range for the next five sessions, from how much the stock has moved lately. It has no view on direction:
 * on 1,202 stocks over 12 separate weeks, recent moves matched the direction of the next five sessions 45% to 52% of the time.
 * The multipliers were fitted on the earlier half of that history. In the later half the ranges held 84% and 52% of five-session moves.
 */
export const OUTLOOK = { sessions: 5, decay: 0.97, window: 60, warmup: 40, minimum: 60, clip: 0.12, k80: 1.43, k50: 0.71 };
export interface Step {
  date: string;
  low80: number;
  low50: number;
  high50: number;
  high80: number;
}
export interface Outlook {
  from: { date: string; price: number };
  steps: Step[];
  /** Earlier five-session periods of this stock, each judged only on what was known before it. */
  tested: { periods: number; in80: number; in50: number };
}
/** Typical daily move before index `t`, recent sessions counting most. One extreme day is capped so it does not set the range alone. */
function spread(returns: number[], t: number): number {
  let sum = 0,
    weight = 0;
  for (let k = t - 1; k >= Math.max(0, t - OUTLOOK.window); k--) {
    const w = OUTLOOK.decay ** (t - 1 - k),
      r = Math.max(-OUTLOOK.clip, Math.min(OUTLOOK.clip, returns[k]!));
    sum += w * r * r;
    weight += w;
  }
  return Math.sqrt(sum / weight);
}
export function outlook(bars: { date: string; close: number }[], ahead: string[]): Outlook | null {
  const n = OUTLOOK.sessions,
    last = bars.at(-1);
  if (bars.length < OUTLOOK.minimum || !last || ahead.length < n || !bars.every((b) => Number.isFinite(b.close) && b.close > 0)) return null;
  const returns = bars.slice(1).map((b, i) => Math.log(b.close / bars[i]!.close)),
    now = spread(returns, returns.length),
    tested = { periods: 0, in80: 0, in50: 0 };
  // Without any movement there is nothing to scale.
  if (!(now > 0)) return null;
  for (let t = OUTLOOK.warmup; t + n < bars.length; t++) {
    const s = spread(returns, t) * Math.sqrt(n);
    if (!(s > 0)) continue;
    const z = Math.abs(Math.log(bars[t + n]!.close / bars[t]!.close)) / s;
    tested.periods++;
    if (z <= OUTLOOK.k80) tested.in80++;
    if (z <= OUTLOOK.k50) tested.in50++;
  }
  return {
    from: { date: last.date, price: last.close },
    steps: ahead.slice(0, n).map((date, i) => {
      const at = (k: number) => last.close * Math.exp(k * now * Math.sqrt(i + 1));
      return { date, low80: at(-OUTLOOK.k80), low50: at(-OUTLOOK.k50), high50: at(OUTLOOK.k50), high80: at(OUTLOOK.k80) };
    }),
    tested,
  };
}
