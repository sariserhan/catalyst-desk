import { etInstant, sessionsBetween, type Session } from "@/domain/time";
import { SECTOR_ETF } from "@/engine/apply";
import type { DocumentInput } from "@/engine/ingest";
import type { BarRow, DirectoryRow, QuoteRow } from "@/providers/types";
export const SEED = 20260916,
  START = etInstant("2026-09-16", 10, 45),
  WARM_FROM = "2026-08-27",
  FIRST = "2026-03-02",
  LAST = "2026-10-16",
  COUNT = 210;
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const mix = (...xs: number[]) => xs.reduce((h, x) => Math.imul(h ^ x, 0x9e3779b1) ^ (h >>> 13), SEED),
  gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
const A = [
    "Alder",
    "Bracken",
    "Cinder",
    "Dunmore",
    "Elmhurst",
    "Fathom",
    "Granary",
    "Hollis",
    "Ironbark",
    "Juniper",
    "Kestrel",
    "Larkspur",
    "Meridian",
    "Norwood",
    "Orchard",
    "Pinnock",
    "Quarry",
    "Rowan",
    "Saltmarsh",
    "Tamarack",
    "Umber",
  ],
  B = ["Dynamics", "Therapeutics", "Networks", "Foundry", "Energy", "Robotics", "Capital", "Logistics", "Orbital", "Materials"];
const SECTOR_OF = ["Defense", "Healthcare", "Technology", "Semiconductors", "Energy", "Industrials", "Financials", "Consumer", "Defense", "Materials"];
export interface Company {
  i: number;
  symbol: string;
  name: string;
  sector: string;
  price: number;
  vol: number;
  range: number;
  revenue: number;
}
export const companies: Company[] = Array.from({ length: COUNT }, (_, i) => {
  const r = rng(mix(i, 7)),
    a = i % 21,
    b = Math.floor(i / 21);
  return {
    i,
    symbol: `Z${A[a]!.slice(0, 2).toUpperCase()}${B[b]![0]}${b > 7 ? "X" : ""}`,
    name: `${A[a]} ${B[b]}`,
    sector: SECTOR_OF[b]!,
    price: 20 + r() * 180,
    vol: 1.5e6 + r() * 6e6,
    range: 0.018 + r() * 0.02,
    revenue: 5e8 + r() * 4e9,
  };
});
export const benchmarks = [{ symbol: "SPY", sector: null as string | null }, ...Object.entries(SECTOR_ETF).map(([sector, symbol]) => ({ symbol, sector }))];
export const sessions: Session[] = sessionsBetween(FIRST, LAST);
const dayIndex = new Map(sessions.map((s, i) => [s.date, i]));

export interface Story {
  at: Date;
  company: number;
  source: string;
  title: string;
  excerpt: string;
  subject: string;
  move: number;
  drift: number;
  volume: number;
  rootUrl?: string;
  counterparty?: string;
}
const story = (
  date: string,
  h: number,
  m: number,
  company: number,
  source: string,
  subject: string,
  title: string,
  excerpt: string,
  move: number,
  drift: number,
  volume: number,
  extra: Partial<Story> = {},
): Story => ({ at: etInstant(date, h, m), company, source, subject, title, excerpt, move, drift, volume, ...extra });
function script(): Story[] {
  const out: Story[] = [],
    r = rng(mix(99)),
    n = (i: number) => companies[i]!.name;
  sessions
    .filter((s) => s.date >= WARM_FROM && s.date !== "2026-09-16")
    .forEach((s, k) => {
      for (let j = 0; j < 3; j++) {
        const c = 21 + ((k * 7 + j * 53) % 180),
          kind = (k + j) % 4,
          h = 10 + Math.floor(r() * 4),
          m = 1 + Math.floor(r() * 13),
          good = r() < 0.55,
          committed = Math.round((companies[c]!.revenue * (s.date >= "2026-09-11" && s.date < "2026-09-16" ? 0.03 : 0.09) * 3) / 1e6),
          drift = (good ? 1 : -1) * (0.01 + r() * 0.03);
        if (kind === 0)
          out.push(
            story(
              s.date,
              h,
              m,
              c,
              "sim_issuer",
              `ct-${k}-${j}`,
              `${n(c)} awarded contract by a regional agency`,
              `Firm-fixed, committed contract worth $${committed} million over three years.`,
              0.006,
              drift,
              2.6,
              { counterparty: "Regional Agency" },
            ),
          );
        if (kind === 1)
          out.push(
            story(
              s.date,
              h,
              m,
              c,
              "sim_social",
              `ru-${k}-${j}`,
              `${n(c)} could be in talks to be acquired`,
              "Unattributed post. No document linked.",
              0.008,
              drift,
              2.1,
            ),
          );
        if (kind === 2)
          out.push(
            story(
              s.date,
              h,
              m,
              c,
              "sim_issuer",
              `bb-${k}-${j}`,
              `${n(c)} expands share repurchase program`,
              "The board approved a program of up to $200 million.",
              0.004,
              drift / 2,
              1.6,
            ),
          );
        if (kind === 3)
          out.push(
            story(
              s.date,
              h,
              m,
              c,
              "sim_wire",
              `wr-${k}-${j}`,
              `${n(c)} selected by a large customer, trade publication reports`,
              "The company has not commented.",
              0.01,
              drift,
              2.2,
            ),
          );
      }
    });
  const d = "2026-09-16",
    root = "https://sim.example/rumor-19";
  out.push(
    story(
      d,
      9,
      52,
      0,
      "sim_issuer",
      "lead",
      `${n(0)} awarded contract by the Coastal Survey Agency`,
      `Firm-fixed, committed contract worth $${Math.round((companies[0]!.revenue * 0.3) / 1e6)} million over three years. Deliveries begin next quarter.`,
      0.007,
      0.05,
      2.9,
      { counterparty: "Coastal Survey Agency" },
    ),
    story(
      d,
      9,
      58,
      0,
      "sim_wire",
      "lead",
      `Coastal Survey Agency names ${n(0)} for sensor order`,
      "The agency published its own award notice describing the order.",
      0,
      0,
      1,
      { counterparty: "Coastal Survey Agency" },
    ),
    story(d, 9, 40, 1, "sim_issuer", "ext", `${n(1)} raises production after record orders`, "Backlog reached a record high.", 0.11, 0, 4),
    story(
      d,
      10,
      5,
      2,
      "sim_social",
      "rumor",
      `${n(2)} reportedly in talks to be acquired by a larger rival`,
      "A widely shared post. No original document.",
      0.012,
      0.004,
      2.2,
      { rootUrl: root },
    ),
    ...Array.from({ length: 12 }, (_, i) =>
      story(
        d,
        10,
        8 + i,
        2,
        "sim_social",
        "rumor",
        `${n(2)} reportedly in talks to be acquired by a larger rival`,
        "A widely shared post. No original document.",
        0,
        0,
        1,
        { rootUrl: `${root}?utm_source=${i}` },
      ),
    ),
    story(
      d,
      10,
      20,
      3,
      "sim_issuer",
      "ceiling",
      `${n(3)} among firms awarded shared procurement ceiling`,
      "The multiple-award contract has a $2 billion ceiling over a five-year period. No minimum is guaranteed.",
      0.004,
      0,
      1.4,
    ),
    story(
      d,
      11,
      20,
      2,
      "sim_issuer",
      "rumor",
      `${n(2)} denies reports of acquisition talks`,
      "The company said it is not in discussions with any party.",
      -0.02,
      -0.01,
      2.5,
    ),
    story(d, 13, 5, 4, "sim_issuer", "guide", `${n(4)} lowers full-year guidance`, "Management cited softer demand.", -0.04, -0.01, 3),
    story(
      "2026-09-17",
      10,
      35,
      0,
      "sim_issuer",
      "adverse",
      `${n(0)} announces public offering of common stock`,
      "Proceeds will fund working capital. Terms were not disclosed.",
      -0.022,
      -0.01,
      3,
    ),
  );
  return out.sort((a, b) => +a.at - +b.at);
}
export const stories = script();
const byCompany = Map.groupBy(stories, (s) => s.company);

/** The lead's chart: a peak, a pullback and a steady base, so a real prior high sits above the price. */
const LEAD_DAY = dayIndex.get("2026-09-16")!;
const shape = (d: number) => {
  const b = LEAD_DAY - d;
  return b > 20 || b < 1 ? 0 : b > 13 ? 0.016 : b > 8 ? -0.022 : 0.0055;
};
interface Day {
  open: number;
  bars: { o: number; h: number; l: number; c: number; v: number }[];
}
const cache = new Map<string, Day>(),
  closes = new Map<string, number[]>();
const factor = (group: number, d: number, k: number) => gauss(rng(mix(group + 5000, d, k)));
const FLOW = Array.from({ length: 26 }, (_, k) => 0.55 + 1.6 * ((k - 12.5) / 12.5) ** 2),
  FLOW_SUM = FLOW.reduce((a, b) => a + b, 0);
/** Every price follows from the seed, so later observations stay unseen until the clock reaches them. */
function day(key: number, d: number): Day {
  const id = `${key}:${d}`,
    hit = cache.get(id);
  if (hit) return hit;
  const co = key < COUNT ? companies[key]! : null,
    bench = co ? null : benchmarks[key - COUNT]!,
    sector = Object.keys(SECTOR_ETF).indexOf(co?.sector ?? bench?.sector ?? ""),
    prev = closes.get(String(key))?.[d - 1] ?? co?.price ?? 100 + (key - COUNT) * 30;
  const s = sessions[d]!,
    r = rng(mix(key, d, 3)),
    n = Math.round((+s.closeAt - +s.openAt) / 900_000),
    size = co ? co.range / 7 : 0.0011,
    demoDay = s.date === "2026-09-16",
    bars: Day["bars"] = [];
  const mine = (co ? byCompany.get(co.i) : undefined)?.filter((x) => x.at < s.closeAt && +x.at > +s.openAt - 6 * 86_400_000) ?? [];
  let p = prev * (1 + gauss(r) * size * (co?.i === 0 && shape(d) ? 0.1 : 0.8));
  const open = p;
  for (let k = 0; k < n; k++) {
    const from = +s.openAt + k * 900_000,
      o = p,
      market = factor(0, d, k) * 0.0007 + (demoDay ? 0.00035 : 0.00002),
      sec = sector < 0 ? 0 : factor(sector + 1, d, k) * 0.0005 + (demoDay ? 0.0002 : 0);
    const calm = co && ((co.i < 5 && s.date >= "2026-09-16") || (co.i === 0 && shape(d))) ? 0.25 : 1;
    let step = market + sec + (co ? gauss(r) * size * calm : 0),
      boost = 1;
    for (const x of mine) {
      if (+x.at >= from && +x.at < from + 900_000) step += x.move;
      if (+x.at < from) step += x.drift / 130;
      if (+x.at < from + 900_000 && x.at >= s.openAt) boost = Math.max(boost, x.volume);
    }
    if (co?.i === 0) step += shape(d) / n;
    p = o * (1 + step);
    const wick = size * (0.6 + r()) * o;
    bars.push({
      o,
      c: p,
      h: Math.max(o, p) + wick,
      l: Math.min(o, p) - wick * (0.6 + r() * 0.6),
      v: Math.round(((co?.vol ?? 4e7) * FLOW[Math.min(25, k)]! * (0.85 + r() * 0.3) * boost) / FLOW_SUM),
    });
  }
  const made = { open, bars };
  cache.set(id, made);
  const list = closes.get(String(key)) ?? [];
  list[d] = p;
  closes.set(String(key), list);
  return made;
}
const symbols = [...companies.map((c) => c.symbol), ...benchmarks.map((b) => b.symbol)];
let built = false;
function build() {
  if (built) return;
  for (let k = 0; k < symbols.length; k++) for (let d = 0; d < sessions.length; d++) day(k, d);
  built = true;
}
const r4 = (x: number) => Math.round(x * 1e4) / 1e4,
  row = (symbol: string, start: Date, b: { o: number; h: number; l: number; c: number; v: number }, timeframe: BarRow["timeframe"]): BarRow => ({
    symbol,
    start,
    open: r4(b.o),
    high: r4(b.h),
    low: r4(b.l),
    close: r4(b.c),
    volume: b.v,
    feed: "sim",
    adjustment: "split",
    timeframe,
  });
export function dailyBars(from: string, before: Date): BarRow[] {
  build();
  return sessions
    .filter((s) => s.date >= from && s.closeAt <= before)
    .flatMap((s) =>
      symbols.map((sym, k) => {
        const x = day(k, dayIndex.get(s.date)!).bars;
        return row(
          sym,
          s.openAt,
          { o: x[0]!.o, c: x.at(-1)!.c, h: Math.max(...x.map((b) => b.h)), l: Math.min(...x.map((b) => b.l)), v: x.reduce((a, b) => a + b.v, 0) },
          "day",
        );
      }),
    );
}
export function intradayBars(after: Date, upTo: Date): BarRow[] {
  build();
  return sessions
    .filter((s) => s.closeAt > after && s.openAt < upTo)
    .flatMap((s) =>
      symbols.flatMap((sym, k) =>
        day(k, dayIndex.get(s.date)!).bars.flatMap((b, j) => {
          const start = new Date(+s.openAt + j * 900_000),
            end = +start + 900_000;
          return end > +after && end <= +upTo ? [row(sym, start, b, "15min")] : [];
        }),
      ),
    );
}
export function quotesAt(now: Date): QuoteRow[] {
  build();
  const s = sessions.find((x) => now >= x.openAt && now < x.closeAt);
  if (!s) return [];
  const t = (+now - +s.openAt) / 900_000,
    k = Math.floor(t),
    d = dayIndex.get(s.date)!;
  return symbols.map((symbol, i) => {
    const b = day(i, d).bars[k]!,
      mid = b.o + (b.c - b.o) * (t - k),
      half = mid * 0.0003;
    return { symbol, feed: "sim", bid: r4(mid - half), ask: r4(mid + half), last: r4(mid), at: now };
  });
}
export const directory = (): DirectoryRow[] => [
  ...companies.map((c) => ({
    symbol: c.symbol,
    name: `${c.name} Common Stock`,
    exchange: c.i % 2 ? "NYSE" : "Nasdaq",
    securityType: "common",
    bankrupt: false,
  })),
  ...benchmarks.map((b) => ({
    symbol: b.symbol,
    name: `${b.sector ?? "Broad market"} benchmark (simulated)`,
    exchange: "NYSE Arca",
    securityType: "fund",
    bankrupt: false,
  })),
];
export const toDocument = (x: Story, i: number, issuer: string): DocumentInput => ({
  externalId: `sim-${i}`,
  title: x.title,
  excerpt: x.excerpt,
  url: `https://sim.example/${i}`,
  rootUrl: x.rootUrl ?? null,
  issuerIds: [issuer],
  subject: x.subject,
  counterparty: x.counterparty ?? null,
  publishedAt: x.at,
  publishedDate: null,
  tz: "America/New_York",
});
