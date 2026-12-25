/** Everything the market pages work out for themselves. None of it reaches a score or a trading rule. */
export interface Fund {
  symbol: string;
  name: string;
  about: string;
  group: "index" | "other" | "world" | "industry";
}
const f = (group: Fund["group"], rows: [string, string, string][]): Fund[] => rows.map(([symbol, name, about]) => ({ symbol, name, about, group }));
/** One fund stands in for each market, because a fund has a free price and an index does not. */
export const FUNDS: Fund[] = [
  ...f("index", [
    ["SPY", "S&P 500", "500 of the largest US companies. What people usually mean by “the market”."],
    ["QQQ", "Nasdaq 100", "100 large companies, most of them in technology."],
    ["DIA", "Dow Jones", "30 old and famous companies."],
    ["IWM", "Small companies", "2,000 smaller US companies. They swing more than the large ones."],
  ]),
  ...f("other", [
    ["USO", "Oil", "Rises when oil gets more expensive. Good for oil companies, bad for airlines."],
    ["GLD", "Gold", "People often buy gold when they are nervous or fear rising prices."],
    ["SLV", "Silver", "Moves like gold, but more wildly."],
    ["UUP", "US dollar", "The dollar against other large currencies."],
    ["TLT", "Long-term US bonds", "Falls when interest rates rise."],
    ["IBIT", "Bitcoin", "Follows the price of bitcoin."],
    ["VIXY", "Fear", "Rises when investors expect wild swings. It loses value over time, so only the daily move says something."],
  ]),
  ...f("world", [
    ["EFA", "Rich countries", "Large companies in Europe, Japan and Australia."],
    ["VGK", "Europe", "Large European companies."],
    ["EWJ", "Japan", "Large Japanese companies."],
    ["FXI", "China", "Large Chinese companies."],
    ["EEM", "Growing countries", "China, Taiwan, India, Brazil and others."],
  ]),
  ...f("industry", [
    ["XLK", "Technology", "Software, computers and phones."],
    ["SMH", "Chips", "Companies that design or make computer chips."],
    ["XLC", "Communications", "Phone companies, social networks and media."],
    ["XLY", "Shopping and leisure", "Things people buy when they feel rich: cars, travel, clothes."],
    ["XLF", "Banks and insurance", "Often gains when interest rates are high."],
    ["XLV", "Health", "Drug makers, hospitals and medical devices."],
    ["XLI", "Industry", "Machines, transport and construction."],
    ["ITA", "Defense", "Aircraft and weapons makers."],
    ["XLE", "Energy", "Oil and gas companies."],
    ["XLB", "Materials", "Chemicals, metals and mining."],
    ["XLU", "Utilities", "Electricity and water. Calm, steady businesses."],
    ["XLRE", "Real estate", "Owners of buildings and land."],
  ]),
];
export interface Tile {
  symbol: string;
  name: string;
  group: string;
  /** Company value. It sets the size of the box. */
  size: number;
  change: number;
  price: number;
}
export interface Box<T> {
  item: T;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Fills a rectangle with boxes in proportion to their size, keeping them as square as it can. Expects sizes above zero. */
export function squarify<T extends { size: number }>(items: T[], x: number, y: number, w: number, h: number): Box<T>[] {
  const out: Box<T>[] = [],
    todo = items.filter((i) => i.size > 0).sort((a, b) => b.size - a.size);
  let left = todo.reduce((n, i) => n + i.size, 0);
  while (todo.length && w > 0 && h > 0) {
    const short = Math.min(w, h),
      scale = (w * h) / left;
    // The longest side over the shortest, for the worst box in the row.
    const worst = (row: T[]) => {
      const areas = row.map((r) => r.size * scale),
        sum = areas.reduce((n, a) => n + a, 0);
      return Math.max((short ** 2 * Math.max(...areas)) / sum ** 2, sum ** 2 / (short ** 2 * Math.min(...areas)));
    };
    const row = [todo.shift()!];
    while (todo.length && worst([...row, todo[0]!]) <= worst(row)) row.push(todo.shift()!);
    const sum = row.reduce((n, r) => n + r.size, 0),
      thick = (sum * scale) / short;
    let at = 0;
    for (const item of row) {
      const long = (item.size / sum) * short;
      out.push(w >= h ? { item, x, y: y + at, w: thick, h: long } : { item, x: x + at, y, w: long, h: thick });
      at += long;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    left -= sum;
  }
  return out;
}
export interface Plot {
  groups: (Box<{ name: string; size: number }> & { change: number })[];
  tiles: Box<Tile>[];
}
/** Industries first, then the companies inside each one, under a strip that holds the industry's name. */
export function heatmap(tiles: Tile[], w: number, h: number, strip: number): Plot {
  const by = Map.groupBy(tiles, (t) => t.group),
    groups = squarify(
      [...by].map(([name, list]) => ({ name, size: list.reduce((n, t) => n + t.size, 0) })),
      0,
      0,
      w,
      h,
    ).map((g) => ({ ...g, change: weighted(by.get(g.item.name)!) }));
  return { groups, tiles: groups.flatMap((g) => squarify(by.get(g.item.name)!, g.x, g.y + strip, g.w, g.h - strip)) };
}
/** The group's move when a large company counts for more, as it does in the big indexes. */
export function weighted(list: { size: number; change: number }[]): number {
  const all = list.reduce((n, t) => n + t.size, 0);
  return all ? list.reduce((n, t) => n + t.size * t.change, 0) / all : 0;
}
/** Seven steps of color. Moves under a tenth of a percent count as no move. */
export const shade = (change: number): -3 | -2 | -1 | 0 | 1 | 2 | 3 => {
  const x = Math.abs(change),
    s = x < 0.001 ? 0 : x < 0.007 ? 1 : x < 0.02 ? 2 : 3;
  return (change < 0 ? -s || 0 : s) as -3 | -2 | -1 | 0 | 1 | 2 | 3;
};
/** Large investors have 45 days after a quarter to report, and the service needs a few more. */
export function reportedQuarter(today: string): string {
  const [y, m] = today.split("-").map(Number) as [number, number];
  for (let k = 0; ; k++) {
    const end = new Date(Date.UTC(y, Math.floor((m - 1) / 3) * 3 - k * 3, 0));
    if (Date.parse(today) - +end >= 49 * 86_400_000) return end.toISOString().slice(0, 10);
  }
}
/** Change against the same month a year before, for prices that rise and fall with the seasons. Expects the newest first. */
export function yearly(list: { month: string; value: number }[]): { month: string; change: number }[] {
  const at = new Map(list.map((x) => [x.month, x.value]));
  return list.flatMap((x) => {
    const old = at.get(`${Number(x.month.slice(0, 4)) - 1}${x.month.slice(4)}`);
    return old ? [{ month: x.month, change: x.value / old - 1 }] : [];
  });
}
export interface Summary {
  headline: string;
  at: string;
  parts: { title: string; lines: string[] }[];
  sources: { url: string; host: string }[];
}
/** Turns the service's marked-up text into plain lines. Its links are kept apart, once each. */
export function readSummary(headline: string, text: string, at: string): Summary {
  const sources = new Map<string, string>();
  const parts = text
    .split(/^#{2,4}\s+/m)
    .map((block) => {
      const [title = "", ...rest] = block.split("\n"),
        lines = rest
          .map((line) =>
            line
              .replace(/\[doc\d+\]\((https?:\/\/[^)\s]+)\)/g, (_, url: string) => {
                try {
                  sources.set(url, new URL(url).hostname.replace(/^www\./, ""));
                } catch {}
                return "";
              })
              .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
              .replace(/\*\*/g, "")
              .replace(/^[-*]\s+/, "")
              .replace(/\s+([.,;])/g, "$1")
              .replace(/\s+/g, " ")
              .trim(),
          )
          .filter((l) => l && !/^\*.*\*$/.test(l) && !/educational purposes/i.test(l));
      return { title: title.trim(), lines };
    })
    .filter((p) => p.title && p.lines.length);
  return { headline, at, parts, sources: [...sources].map(([url, host]) => ({ url, host })) };
}
/** What kind of news a story is, in everyday words. */
const KIND: Record<string, string> = {
  MA: "Takeover",
  M_AND_A: "Takeover",
  EARNINGS: "Company results",
  SECTOR: "Industry",
  GUIDANCE: "Company forecast",
  PRODUCT: "Product",
  PRODUCT_LAUNCH: "New product",
  LEGAL: "Court or law",
  REGULATORY: "Government rules",
  ANALYST: "Analyst opinion",
  ANALYST_RATING: "Analyst opinion",
  MACRO: "Economy",
  PARTNERSHIP: "Partnership",
  CONTRACT: "Contract",
  LEADERSHIP: "Leadership",
  MANAGEMENT: "Leadership",
  IPO: "New on the stock market",
};
export const kindOf = (x: string | null | undefined): string | null => (x ? (KIND[x.toUpperCase()] ?? null) : null);
