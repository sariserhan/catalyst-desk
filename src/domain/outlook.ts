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

export interface Candle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}
export interface Guess {
  days: Candle[];
  /** Last day of each earlier stretch that was copied, closest match first. */
  alike: string[];
  /** Earlier guesses for this stock, each made only from what was known before it. */
  tested: { periods: number; right: number };
}
/**
 * A drawing of one possible future. It finds the earlier stretch of this stock that looks most like its last ten sessions
 * and replays what followed it from the latest close. Averaging several stretches was no better at direction and drew an unreal flat line. It is a picture, not an edge:
 * on 1,369 stocks over eight separate weeks it called up or down correctly 50% of the time, the same as a coin flip.
 */
export const GUESS = { pattern: 10, matches: 1, sessions: OUTLOOK.sessions, minimum: OUTLOOK.minimum, scale: 2 };
function follow(bars: Candle[], returns: number[], end: number): { path: [number, number, number, number][]; alike: number[] } | null {
  const { pattern: m, matches, sessions: n, scale } = GUESS,
    size = (from: number) => Math.sqrt(returns.slice(from, from + m).reduce((s, r) => s + r * r, 0) / m),
    now = size(end - m),
    found: { t: number; far: number; q: number }[] = [];
  if (!(now > 0)) return null;
  // Bar `t` closes the stretch, and the `n` bars after it must have happened by bar `end`.
  for (let t = m; t + n <= end; t++) {
    const then = size(t - m);
    if (!(then > 0)) continue;
    let far = 0;
    for (let k = 0; k < m; k++) far += (returns[end - m + k]! / now - returns[t - m + k]! / then) ** 2;
    found.push({ t, far, q: Math.max(1 / scale, Math.min(scale, now / then)) });
  }
  if (found.length < matches) return null;
  const best = found.sort((a, b) => a.far - b.far || b.t - a.t).slice(0, matches);
  return {
    alike: best.map((b) => b.t),
    path: Array.from({ length: n }, (_, i) =>
      (["open", "high", "low", "close"] as const).map((k) => best.reduce((s, b) => s + b.q * Math.log(bars[b.t + 1 + i]![k] / bars[b.t]!.close), 0) / matches),
    ) as [number, number, number, number][],
  };
}
export function guess(bars: Candle[], ahead: string[]): Guess | null {
  const n = GUESS.sessions,
    last = bars.length - 1;
  if (bars.length < GUESS.minimum || ahead.length < n || !bars.every((b) => [b.open, b.high, b.low, b.close].every((v) => Number.isFinite(v) && v > 0)))
    return null;
  const returns = bars.slice(1).map((b, i) => Math.log(b.close / bars[i]!.close)),
    f = follow(bars, returns, last);
  if (!f) return null;
  const tested = { periods: 0, right: 0 };
  for (let t = OUTLOOK.warmup; t + n <= last; t++) {
    const said = follow(bars, returns, t)?.path.at(-1)![3],
      real = Math.log(bars[t + n]!.close / bars[t]!.close);
    if (!said || !real) continue;
    tested.periods++;
    if (Math.sign(said) === Math.sign(real)) tested.right++;
  }
  const from = bars[last]!.close;
  return {
    alike: f.alike.map((t) => bars[t]!.date),
    days: f.path.map(([o, h, l, c], i) => ({
      date: ahead[i]!,
      open: from * Math.exp(o),
      high: from * Math.exp(h),
      low: from * Math.exp(l),
      close: from * Math.exp(c),
    })),
    tested,
  };
}
