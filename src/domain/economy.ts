import { yearly } from "./market";
/**
 * Reads official numbers and says whether each leans for or against share prices.
 * The limits below are this app's own rules of thumb. They have not been tested, and none of this reaches a score or a trading rule.
 */
export type Lean = 1 | 0 | -1;
export interface Reading {
  name: string;
  value: string;
  /** What changed, or what the number is compared with. */
  note: string;
  lean: Lean;
  why: string;
  as: string;
}
export interface Family {
  key: string;
  name: string;
  about: string;
  source: { name: string; url: string };
  readings: Reading[];
  lean: Lean | null;
  /** False for a family that is shown but not counted. */
  counts: boolean;
}
interface Month {
  month: string;
  value: number;
}
export interface Economy {
  /** Oldest first. */
  rates?: { date: string; short: number; two: number; ten: number }[];
  real?: { date: string; ten: number }[];
  /** Newest first. */
  prices?: Month[];
  core?: Month[];
  factory?: Month[];
  jobless?: Month[];
  jobs?: Month[];
  pay?: Month[];
  openings?: Month[];
  temps?: Month[];
  hours?: Month[];
  /** Newest first. */
  fed?: { date: string; rate: number; low: number; high: number }[];
  /** Billions of dollars, newest first. */
  holdings?: { date: string; value: number }[];
  parked?: { date: string; value: number }[];
  cash?: { date: string; value: number }[];
  /** Closing prices of funds on shared days, oldest first. */
  funds?: { days: string[]; close: Record<string, (number | null)[]> };
}
const pick = (x: number, good: boolean, bad: boolean): Lean => (Number.isFinite(x) ? (good ? 1 : bad ? -1 : 0) : 0),
  p = (x: number, n = 1) => `${x.toFixed(n)}%`,
  signed = (x: number, n = 1, unit = "%") => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(n)}${unit}`;
export const monthName = (x: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" }).format(new Date(`${x.slice(0, 7)}-01T00:00:00Z`));
const dayName = (x: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${x}T00:00:00Z`));
/** The reading closest to so many days before the newest one. Expects the newest first. */
function earlier<T extends { date: string }>(list: T[], days: number): T | undefined {
  const at = Date.parse(list[0]?.date ?? "") - days * 86_400_000,
    found = list.find((x) => Date.parse(x.date) <= at);
  // A gap in the data must not pass for a longer period than was asked for.
  return found && at - Date.parse(found.date) <= 14 * 86_400_000 ? found : undefined;
}
/** The value a number of months before the newest, or nothing when that month is missing. */
function monthsBefore(list: Month[], n: number): Month | undefined {
  if (!list[0]) return undefined;
  const [y, m] = list[0].month.split("-").map(Number) as [number, number],
    want = new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7);
  return list.find((x) => x.month === want);
}
/** Change of a fund's price over about a month of trading, in percent. */
export function moved(funds: Economy["funds"], symbol: string, sessions = 21): number | null {
  const list = funds?.close[symbol],
    now = list?.at(-1),
    then = list?.at(-1 - sessions);
  return now && then ? (now / then - 1) * 100 : null;
}
/** How wildly the market swung over the last month, as a yearly rate in percent. */
export function swings(funds: Economy["funds"], symbol = "SPY", sessions = 21): number | null {
  const list = funds?.close[symbol]?.slice(-sessions - 1);
  if (!list || list.length <= sessions || list.some((x) => !x)) return null;
  const moves = list.slice(1).map((x, i) => Math.log(x! / list[i]!)),
    mean = moves.reduce((a, b) => a + b, 0) / moves.length;
  return Math.sqrt((moves.reduce((a, b) => a + (b - mean) ** 2, 0) / (moves.length - 1)) * 252) * 100;
}
const BOLD = ["XLK", "SMH", "XLY", "XLF", "XLI"],
  SAFE = ["XLU", "XLV", "XLP"];
/** Funds that stand for the economy, and never for a trade. */
export const GAUGES = ["SPY", "HYG", "IEF", "USO", "UUP", ...BOLD, ...SAFE];
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
/** One vote each. A family leans one way when at least a third of its readings do, after those pointing the other way are taken off. */
export const leanOf = (list: Lean[]): Lean | null => {
  if (!list.length) return null;
  const m = mean(list);
  return m >= 1 / 3 ? 1 : m <= -1 / 3 ? -1 : 0;
};
export function families(e: Economy): Family[] {
  const rate = e.rates?.at(-1),
    back = e.rates ? earlier([...e.rates].reverse(), 28) : undefined,
    real = e.real?.at(-1),
    realBack = e.real ? earlier([...e.real].reverse(), 28) : undefined,
    out: Family[] = [],
    TREASURY = { name: "US Treasury", url: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates" },
    BLS = { name: "Bureau of Labor Statistics", url: "https://www.bls.gov/bls/newsrels.htm" },
    NYFED = { name: "Federal Reserve Bank of New York", url: "https://www.newyorkfed.org/markets/data-hub" },
    PRICES = { name: "Alpaca fund prices", url: "https://alpaca.markets/data" },
    add = (f: Omit<Family, "lean" | "counts" | "readings"> & { readings: (Reading | null)[]; counts?: boolean }) => {
      const readings = f.readings.filter((r): r is Reading => !!r);
      out.push({ ...f, readings, counts: f.counts ?? true, lean: leanOf(readings.map((r) => r.lean)) });
    };
  const last = e.funds?.days.at(-1),
    junk = moved(e.funds, "HYG"),
    safe = moved(e.funds, "IEF"),
    curve = rate ? rate.ten - rate.short : 0;
  add({
    key: "bonds",
    name: "Bond markets",
    about: "People who lend money are often early to notice trouble.",
    source: { ...TREASURY, name: "US Treasury, and Alpaca fund prices" },
    readings: [
      rate
        ? {
            name: "Long loans against short ones",
            value: signed(curve, 2, " points"),
            note: `10 years pays ${p(rate.ten, 2)}, 3 months ${p(rate.short, 2)}`,
            lean: pick(curve, curve > 0.5, curve < 0),
            why:
              curve < 0
                ? "Short loans pay more than long ones. That has often come before a weak economy."
                : curve > 0.1
                  ? "Long loans pay more, which is normal."
                  : "Both pay about the same. Normally long loans pay more.",
            as: dayName(rate.date),
          }
        : null,
      junk !== null && safe !== null
        ? {
            name: "Lending to risky companies",
            value: signed(junk - safe),
            note: "risky company loans against safe government loans, in a month",
            lean: pick(junk - safe, junk - safe > 0.5, junk - safe < -0.5),
            why: "When risky loans do better than safe ones, lenders are not worried.",
            as: dayName(last!),
          }
        : null,
    ],
  });
  const rose = (now: number, then: number | undefined, name: string, why: string, as: string): Reading | null =>
    then === undefined
      ? null
      : {
          name,
          value: p(now, 2),
          note: `${signed(now - then, 2, " points")} in a month`,
          lean: pick(now - then, now - then < -0.15, now - then > 0.15),
          why,
          as: dayName(as),
        };
  add({
    key: "rates",
    name: "Interest rates",
    about: "When safe loans pay more, fewer people want risky shares.",
    source: TREASURY,
    readings: rate
      ? [
          rose(rate.two, back?.two, "2-year government loan", "It follows what people expect the central bank to do.", rate.date),
          rose(rate.ten, back?.ten, "10-year government loan", "House loans and company loans follow it.", rate.date),
          real
            ? rose(real.ten, realBack?.ten, "10-year, after rising prices", "What a safe saver really earns. High makes shares look expensive.", real.date)
            : null,
        ]
      : [],
  });
  const living = yearly(e.prices ?? [])[0],
    core = yearly(e.core ?? [])[0],
    made = yearly(e.factory ?? [])[0],
    fed = e.fed?.[0],
    fedBack = e.fed ? earlier(e.fed, 180) : undefined,
    held = e.holdings?.[0],
    heldBack = e.holdings ? earlier(e.holdings, 91) : undefined,
    tight = fed && living ? fed.rate - living.change * 100 : null;
  add({
    key: "policy",
    name: "The central bank",
    about: "The Federal Reserve sets the interest rate that every other rate follows.",
    source: NYFED,
    readings: [
      fed && fedBack
        ? {
            name: "The rate it aims for",
            value: `${p(fed.low, 2)} to ${p(fed.high, 2)}`,
            note: fed.high === fedBack.high ? "the same as six months ago" : `${signed(fed.high - fedBack.high, 2, " points")} in six months`,
            lean: pick(fed.high, fed.high < fedBack.high, fed.high > fedBack.high),
            why: "Cuts make borrowing cheaper, which shares usually like.",
            as: dayName(fed.date),
          }
        : null,
      fed && tight !== null
        ? {
            name: "That rate, after rising prices",
            value: signed(tight, 1, " points"),
            note: `the rate is ${p(fed.rate, 2)}, prices rise ${p(living!.change * 100)}`,
            lean: pick(tight, tight < 0.5, tight > 1.5),
            why: "Well above zero slows the economy down on purpose.",
            as: dayName(fed.date),
          }
        : null,
      held && heldBack
        ? {
            name: "Loans the central bank owns",
            value: `$${(held.value / 1000).toFixed(2)} trillion`,
            note: `${signed((held.value / heldBack.value - 1) * 100)} in three months`,
            lean: pick(held.value, held.value / heldBack.value > 1.005, held.value / heldBack.value < 0.995),
            why: "When it buys, more money looks for a home. When it sells, less does.",
            as: dayName(held.date),
          }
        : null,
    ],
  });
  const price = (x: { month: string; change: number } | undefined, name: string, why: string): Reading | null =>
    x
      ? {
          name,
          value: signed(x.change * 100),
          note: "against the same month a year before",
          lean: pick(x.change, x.change <= 0.025, x.change >= 0.035),
          why,
          as: monthName(x.month),
        }
      : null;
  const expect = rate && real && real.date === rate.date ? rate.ten - real.ten : null;
  add({
    key: "inflation",
    name: "Rising prices",
    about: "The central bank aims for about 2% a year. Well above that, it keeps interest rates high.",
    source: { ...BLS, name: "Bureau of Labor Statistics, and US Treasury" },
    readings: [
      price(living, "Consumer prices", "What people pay for daily life."),
      price(core, "Without food and energy", "The central bank watches this one, because food and fuel jump around."),
      price(made, "What producers charge", "It often reaches the shops some months later."),
      expect !== null
        ? {
            name: "What investors expect",
            value: `${p(expect, 2)} a year`,
            note: "on average for ten years",
            lean: pick(expect, expect >= 1.8 && expect <= 2.5, expect > 2.75),
            why: "Worked out from two kinds of government loan. Close to 2% means people trust the central bank.",
            as: dayName(rate!.date),
          }
        : null,
    ],
  });
  const quarter = (list: Month[] | undefined, name: string, show: (x: number) => string, why: string): Reading | null => {
    const now = list?.[0],
      then = list && monthsBefore(list, 3);
    if (!now || !then) return null;
    const x = (now.value / then.value - 1) * 100;
    return { name, value: show(now.value), note: `${signed(x)} in three months`, lean: pick(x, x > 1, x < -1), why, as: monthName(now.month) };
  };
  const hours = e.hours?.[0],
    hoursBack = e.hours && monthsBefore(e.hours, 12);
  add({
    key: "leading",
    name: "Early signs",
    about: "Numbers that tend to turn before the rest of the economy does.",
    source: BLS,
    readings: [
      quarter(e.openings, "Open jobs", (x) => `${(x / 1000).toFixed(1)} million`, "Companies stop looking for people before they let people go."),
      quarter(e.temps, "Temporary workers", (x) => `${(x / 1000).toFixed(2)} million`, "They are the first to be hired and the first to go."),
      hours && hoursBack
        ? {
            name: "Factory hours",
            value: `${hours.value.toFixed(1)} a week`,
            note: `${signed(hours.value - hoursBack.value, 1, " hours")} in a year`,
            lean: pick(hours.value, hours.value - hoursBack.value >= 0.2, hours.value - hoursBack.value <= -0.2),
            why: "Factories cut hours before they cut jobs.",
            as: monthName(hours.month),
          }
        : null,
    ],
  });
  const jobs = e.jobs?.[0],
    jobsBack = e.jobs && monthsBefore(e.jobs, 3),
    added = jobs && jobsBack ? (jobs.value - jobsBack.value) / 3 : null,
    out3 = (e.jobless ?? []).slice(0, 3).map((x) => x.value),
    low = Math.min(...(e.jobless ?? []).slice(0, 13).map((x) => x.value)),
    up = out3.length === 3 ? mean(out3) - low : null,
    pay = yearly(e.pay ?? [])[0],
    richer = pay && living && pay.month === living.month ? (pay.change - living.change) * 100 : null;
  add({
    key: "now",
    name: "The economy today",
    about: "Whether people have work and earn more.",
    source: BLS,
    readings: [
      jobs && added !== null
        ? {
            name: "New jobs",
            value: `${signed(added, 0, ",000")} a month`,
            note: "average of three months",
            lean: pick(added, added > 100, added < 25),
            why: "More paychecks mean more spending.",
            as: monthName(jobs.month),
          }
        : null,
      up !== null
        ? {
            name: "People looking for work",
            value: p(e.jobless![0]!.value),
            note: `three-month average is ${signed(up, 1, " points")} from the lowest month in a year`,
            lean: pick(up, up < 0.2, up >= 0.5),
            why: "A rise of half a point has nearly always come with a recession.",
            as: monthName(e.jobless![0]!.month),
          }
        : null,
      pay && richer !== null
        ? {
            name: "Pay",
            value: signed(pay.change * 100),
            note: `${signed(richer, 1, " points")} against prices, in a year`,
            lean: pick(richer, richer > 0.5, richer < 0),
            why: "When pay grows faster than prices, people can buy more.",
            as: monthName(pay.month),
          }
        : null,
    ],
  });
  const group = (list: string[]) => {
      const x = list.flatMap((s) => moved(e.funds, s) ?? []);
      return x.length === list.length ? mean(x) : null;
    },
    bold = group(BOLD),
    calm = group(SAFE),
    wild = swings(e.funds),
    fund = (symbol: string, name: string, limit: number, why: string): Reading | null => {
      const x = moved(e.funds, symbol);
      return x === null ? null : { name, value: signed(x), note: "in a month", lean: pick(x, x < -limit, x > limit), why, as: dayName(last!) };
    };
  add({
    key: "sectors",
    name: "What investors prefer",
    about: "Whether they pick bold industries or safe ones. Shown for interest and not counted, because it is made of share prices itself.",
    source: PRICES,
    counts: false,
    readings: [
      bold !== null && calm !== null
        ? {
            name: "Bold against safe",
            value: signed(bold - calm, 1, " points"),
            note: `bold ${signed(bold)}, safe ${signed(calm)}, in a month`,
            lean: pick(bold - calm, bold - calm > 1, bold - calm < -1),
            why: "Bold is technology, chips, shopping, banks and industry. Safe is electricity, health and groceries.",
            as: dayName(last!),
          }
        : null,
    ],
  });
  add({
    key: "stress",
    name: "Market stress",
    about: "Things that make investors nervous when they jump.",
    source: PRICES,
    readings: [
      wild !== null
        ? {
            name: "How wildly the market swings",
            value: `${wild.toFixed(0)}% a year`,
            note: "at the pace of the last month",
            lean: pick(wild, wild < 13, wild > 22),
            why: "About 15 is normal. Above 22 people are nervous.",
            as: dayName(last!),
          }
        : null,
      fund("USO", "Oil", 10, "Expensive oil costs drivers, airlines and factories money."),
      fund("UUP", "The US dollar", 1.5, "A strong dollar makes US goods expensive abroad."),
    ],
  });
  const flow = (list: Economy["cash"], name: string, note: string, why: string): Reading | null => {
    const now = list?.[0],
      then = list && earlier(list, 28);
    if (!now || !then) return null;
    const x = now.value - then.value;
    return {
      name,
      value: `$${now.value.toFixed(now.value < 10 ? 1 : 0)} billion`,
      note: `${signed(x, 0, " billion")} in a month${note}`,
      lean: pick(x, x < -100, x > 100),
      why,
      as: dayName(now.date),
    };
  };
  add({
    key: "plumbing",
    name: "Money in the system",
    about: "Cash that sits with the government or the central bank cannot buy shares.",
    source: { ...NYFED, name: "Federal Reserve Bank of New York, and US Treasury" },
    readings: [
      flow(e.cash, "The government’s bank account", "", "When it fills up, money has left the banks."),
      flow(e.parked, "Cash parked at the central bank", "", "Money that funds could not find a better use for."),
    ],
  });
  return out;
}
export function backdrop(list: Family[]): { lean: Lean; good: number; bad: number; flat: number } | null {
  const seen = list.filter((f) => f.counts && f.lean !== null),
    n = (x: Lean) => seen.filter((f) => f.lean === x).length;
  // With half the families missing, one word for all of them would claim too much.
  if (seen.length < 5) return null;
  return { lean: leanOf(seen.map((f) => f.lean!))!, good: n(1), bad: n(-1), flat: n(0) };
}
export interface Release {
  date: string;
  time: string;
  what: string;
  about: string;
  url: string;
}
const JOBS = [
    "Jobs report",
    "How many people found work, and how many are looking.",
    "8:30 AM",
    "https://www.bls.gov/schedule/news_release/empsit.htm",
  ] as const,
  CPI = ["Consumer prices", "How fast daily life gets more expensive.", "8:30 AM", "https://www.bls.gov/schedule/news_release/cpi.htm"] as const,
  PPI = ["Producer prices", "What companies charge each other.", "8:30 AM", "https://www.bls.gov/schedule/news_release/ppi.htm"] as const,
  GDP = ["Growth of the economy", "Everything the country made in a quarter.", "8:30 AM", "https://www.bea.gov/news/schedule"] as const,
  PCE = ["Income and spending", "Holds the price measure the central bank likes best.", "8:30 AM", "https://www.bea.gov/news/schedule"] as const,
  FED = [
    "Central bank decision",
    "It says whether interest rates change. The market often jumps at that minute.",
    "2:00 PM",
    "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
  ] as const;
/** Copied from the official 2027 schedules on December 25, 2026. The agencies block programs from reading them, so the list has to be renewed by hand each year.
 * The Federal Reserve meets in October 2027 too, but announced on November 12, 2026 that it will not decide on rates there. */
export const RELEASES: Release[] = (
  [
    [JOBS, "01-08 02-05 03-05 04-02 05-07 06-04 07-02 08-06 09-03 10-08 11-05 12-03"],
    [CPI, "01-13 02-11 03-10 04-13 05-12 06-10 07-14 08-11 09-14 10-14 11-10 12-10"],
    [PPI, "01-14 02-12 03-12 04-14 05-13 06-11 07-15 08-10 09-10 10-15 11-12 12-15"],
    [GDP, "01-28 02-25 03-31 04-29 05-27 06-25 07-29 08-25 09-30 10-28 11-24 12-22"],
    [PCE, "01-28 02-25 03-31 04-29 05-27 06-25 07-29 08-25 09-30 10-28 11-24 12-22"],
    [FED, "01-27 03-17 04-28 06-09 07-28 09-15 11-17"],
  ] as const
)
  .flatMap(([[what, about, time, url], days]) => days.split(" ").map((d) => ({ date: `2027-${d}`, time, what, about, url })))
  .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
