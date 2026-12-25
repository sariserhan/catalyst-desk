export interface Bar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b),
    m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
const sound = (b: Bar) => [b.open, b.high, b.low, b.close].every((x) => Number.isFinite(x) && x > 0) && b.high >= b.low;

/** N: median true range over prior close for the last 20 completed sessions. Needs 21. */
export function typicalRange(bars: Bar[]): number | null {
  const w = bars.slice(-21);
  if (w.length < 21 || !w.every(sound)) return null;
  const n = median(w.slice(1).map((b, i) => (Math.max(b.high, w[i]!.close) - Math.min(b.low, w[i]!.close)) / w[i]!.close));
  return n && n > 0 ? n : null;
}
export const extension = (current: number, baseline: number, n: number) => (baseline > 0 && n > 0 ? Math.max(0, current / baseline - 1) / n : null);

export interface CumVolume {
  date: string;
  feed: string;
  barMinutes: number;
  elapsed: number;
  cum: number;
  complete: boolean;
}
/** Compares like with like only: same feed, bar size and elapsed minute. */
export function relativeVolume(today: CumVolume, prior: CumVolume[], minSessions: number): number | null {
  const same = prior
    .filter((p) => p.complete && p.feed === today.feed && p.barMinutes === today.barMinutes && p.elapsed === today.elapsed && p.date < today.date)
    .slice(-20);
  if (!today.complete || same.length < minSessions) return null;
  const m = median(same.map((p) => p.cum));
  return m && m > 0 ? today.cum / m : null;
}
/** Nearest swing high above P: strictly above two completed sessions on each side. */
export function swingHigh(bars: Bar[], above: number): { price: number; date: string } | null {
  const w = bars.slice(-20);
  let best: { price: number; date: string } | null = null;
  for (let i = 2; i < w.length - 2; i++) {
    const h = w[i]!.high;
    if (h > above && [i - 2, i - 1, i + 1, i + 2].every((j) => h > w[j]!.high) && (!best || h < best.price)) best = { price: h, date: w[i]!.date };
  }
  return best;
}
/** What the watchlist looks for first. These are preferences: they never make a stock eligible or block one. */
export const PREFER = { marketCap: 2e9, range: [0.015, 0.06] as const, capDays: 14 };
/** Yes, no, or unknown when the figure is missing or too old to rely on. */
export function preferred(i: { marketCap: number | null; capAsOf: string | null; range: number | null }, today: string) {
  const age = i.capAsOf ? (Date.parse(today) - Date.parse(i.capAsOf)) / 86_400_000 : Infinity,
    cap = i.marketCap !== null && age <= PREFER.capDays ? i.marketCap : null;
  return {
    marketCap: cap,
    capOk: cap === null ? null : cap > PREFER.marketCap,
    rangeOk: i.range === null ? null : i.range >= PREFER.range[0] && i.range <= PREFER.range[1],
  };
}
export const average = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** Shares that may be screened: ordinary ones, and the US certificates of a foreign company's shares. Mirrored in SQL as ('common','adr'). */
const SCREENED = ["common", "adr"];
export function eligibility(
  i: { bars: Bar[]; securityType: string; issuerStatus: string; active: boolean; tradable: boolean | null; unresolvedAction: boolean; consolidated: boolean },
  p: { minSessions: number; minPrice: number; minDollarVolume: number },
) {
  const reasons: string[] = [],
    last = i.bars.at(-1);
  const dollar = i.bars.length >= 20 ? median(i.bars.slice(-20).map((b) => b.close * b.volume)) : null;
  if (!SCREENED.includes(i.securityType)) reasons.push(i.securityType === "unknown" ? "security type unresolved" : `security type is ${i.securityType}`);
  if (i.issuerStatus !== "active") reasons.push(i.issuerStatus === "unknown" ? "issuer status unresolved" : `issuer is ${i.issuerStatus}`);
  if (!i.active || i.tradable === false) reasons.push("not tradable");
  if (i.unresolvedAction) reasons.push("unresolved corporate action");
  if (i.bars.length < p.minSessions) reasons.push(`${i.bars.length} of ${p.minSessions} sessions available`);
  if (!i.consolidated) reasons.push("no consolidated volume series");
  if (last && last.close < p.minPrice) reasons.push("previous close below minimum");
  if (dollar === null) reasons.push("dollar volume unavailable");
  else if (dollar < p.minDollarVolume) reasons.push("dollar volume below minimum");
  return { eligible: reasons.length === 0, reasons, priorClose: last?.close ?? null, medianDollarVolume: dollar, rangeFraction: typicalRange(i.bars) };
}
