/** Works out how unusual the talk about a stock is. Talk never feeds a score or a trading rule. */
export const TALKING = { least: 10, floor: 5, loud: 1.5, days: 5 };
/** Tickers that are also everyday words or trading slang. Counting them in posts counts sentences, not stocks. */
const WORDS = new Set(
  "A AI ALL AM AN ANY ARE AS AT ATH BE BEST BIG BIT BRO BY CAN CAR CASH CC CEO COST DAY DD DO DTE DUE EAT EDGE EOD ES EU EV EVER FAST FLOW FOR FREE FUN GAIN GO GOOD HAS HE HOLD HOPE HUGE IP IQ IRS IT JOB KEY LIFE LINE LIVE LOVE LOW MAIN MAN ME MIND MOVE NEW NEXT NICE NOW OI ON ONE OPEN OR OUT PAY PLAN PLAY PM PR PRE REAL RH ROAD RR RSI SAFE SAY SEE SO STAY TA TEAM TECH TRUE TV TWO UK UP US USA VERY WELL WHO WAY WOW YOU".split(
    " ",
  ),
);
export const isWord = (symbol: string) => WORDS.has(symbol);
export interface Count {
  now: number;
  before: number | null;
  /** What `before` is: this stock's own average, or only the count a day earlier. */
  basis: "average" | "yesterday" | "none";
  times: number | null;
}
/** Below the floor every stock counts as equally quiet, so three posts instead of one is not a threefold jump. */
export function compare(now: number, average: number | null, yesterday: number | null, busier = 1): Count {
  const before = average ?? yesterday;
  return {
    now,
    before,
    basis: average !== null ? "average" : yesterday !== null ? "yesterday" : "none",
    times: before === null ? null : now / Math.max(before * Math.max(1, busier), TALKING.floor),
  };
}
/** How much busier the whole list is than usual. On a Monday everybody talks more, and that says nothing about one stock. */
export function busier(rows: { now: number; before: number | null }[]): number {
  const both = rows.filter((r) => r.before !== null),
    old = both.reduce((n, r) => n + r.before!, 0);
  return old > 0 ? both.reduce((n, r) => n + r.now, 0) / old : 1;
}
export interface Talked {
  symbol: string;
  reddit: number | null;
  reddit_average: number | null;
  reddit_yesterday: number | null;
  mentions: number | null;
  usual: number | null;
}
export type Ranked<T> = T & { onReddit: Count | null; everywhere: Count | null; times: number | null; size: number };
/** Loudest compared with normal first, not the most famous. A small count can never lead. */
export function rank<T extends Talked>(rows: T[]): { loud: Ranked<T>[]; normal: Ranked<T>[] } {
  const usable = rows.filter((r) => r.reddit !== null && !isWord(r.symbol)),
    crowd = busier(usable.map((r) => ({ now: r.reddit!, before: r.reddit_average ?? r.reddit_yesterday })));
  const all = rows.flatMap((r): Ranked<T>[] => {
    const onReddit = r.reddit === null || isWord(r.symbol) ? null : compare(r.reddit, r.reddit_average, r.reddit_yesterday, crowd),
      everywhere = r.mentions === null ? null : compare(r.mentions, r.usual, null),
      counts = [onReddit, everywhere].filter((c): c is Count => c !== null && c.now >= TALKING.least);
    if (!counts.length) return [];
    const times = counts.flatMap((c) => (c.times === null ? [] : [c.times]));
    return [{ ...r, onReddit, everywhere, times: times.length ? Math.max(...times) : null, size: Math.max(...counts.map((c) => c.now)) }];
  });
  return {
    loud: all.filter((r) => r.times !== null && r.times >= TALKING.loud).sort((a, b) => b.times! - a.times! || b.size - a.size),
    normal: all.filter((r) => r.times === null || r.times < TALKING.loud).sort((a, b) => b.size - a.size),
  };
}
export type Mood = "hopeful" | "worried" | "mixed";
export const moodOf = (tone: string | null | undefined): Mood | null =>
  !tone ? null : /bullish/i.test(tone) ? "hopeful" : /bearish/i.test(tone) ? "worried" : /neutral/i.test(tone) ? "mixed" : null;
/** From an average between -1 and 1. */
export const moodFrom = (x: number): Mood => (x > 0.15 ? "hopeful" : x < -0.15 ? "worried" : "mixed");
/** The last week against the three weeks before it. Single days jump around too much to compare. */
export function drift(scores: (number | null)[]): { week: number; before: number; way: "up" | "down" | "flat" } | null {
  const known = (a: (number | null)[]) => a.filter((x): x is number => x !== null),
    mean = (a: number[]) => a.reduce((n, x) => n + x, 0) / a.length,
    week = known(scores.slice(-7)),
    before = known(scores.slice(0, -7));
  if (week.length < 4 || before.length < 7) return null;
  const a = mean(week),
    b = mean(before);
  return { week: a, before: b, way: a - b > 8 ? "up" : a - b < -8 ? "down" : "flat" };
}
