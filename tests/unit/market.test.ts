import { expect, it } from "vitest";
import { heatmap, kindOf, readSummary, reportedQuarter, shade, squarify, weighted, yearly, type Tile } from "@/domain/market";
import { parseMonthly, parseSnapshots, parseYields } from "@/providers/market";
const tile = (symbol: string, group: string, size: number, change = 0.01): Tile => ({ symbol, name: symbol, group, size, change, price: 1 });
it("fills the map exactly, in proportion, without overlaps", () => {
  const boxes = squarify(
    [6, 6, 4, 3, 2, 2, 1].map((size) => ({ size })),
    0,
    0,
    600,
    400,
  );
  expect(boxes.reduce((n, b) => n + b.w * b.h, 0)).toBeCloseTo(240_000);
  for (const b of boxes) {
    expect(b.w * b.h).toBeCloseTo((b.item.size / 24) * 240_000);
    expect(Math.max(b.w / b.h, b.h / b.w)).toBeLessThan(3);
    expect(b.x >= -1e-6 && b.y >= -1e-6 && b.x + b.w <= 600.001 && b.y + b.h <= 400.001).toBe(true);
  }
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(i + 1))
      expect(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6).toBe(false);
  expect(squarify([{ size: 0 }], 0, 0, 9, 9)).toEqual([]);
});
it("keeps each company inside its industry and weighs the industry by size", () => {
  const p = heatmap([tile("A", "Tech", 9, 0.02), tile("B", "Tech", 1, -0.08), tile("C", "Oil", 5)], 300, 200, 20);
  expect(p.groups.map((g) => [g.item.name, +g.change.toFixed(3)])).toEqual([
    ["Tech", 0.01],
    ["Oil", 0.01],
  ]);
  const oil = p.groups[1]!,
    c = p.tiles.find((t) => t.item.symbol === "C")!;
  expect([c.x, c.y, c.w, c.h]).toEqual([oil.x, oil.y + 20, oil.w, oil.h - 20]);
  expect(weighted([])).toBe(0);
});
it("colors by size of the move, with a neutral middle", () => {
  expect([0, 0.0009, -0.0009, 0.005, -0.01, 0.02, -0.3].map(shade)).toEqual([0, 0, 0, 1, -2, 3, -3]);
});
it("asks for the last quarter large investors have finished reporting", () => {
  expect(["2026-12-25", "2026-11-17", "2026-11-18", "2027-01-05", "2027-02-20"].map(reportedQuarter)).toEqual([
    "2026-09-30",
    "2026-06-30",
    "2026-09-30",
    "2026-09-30",
    "2026-12-31",
  ]);
});
it("compares prices with the same month a year before", () => {
  expect(
    yearly([
      { month: "2026-11", value: 103 },
      { month: "2026-10", value: 102 },
      { month: "2025-11", value: 100 },
    ]),
  ).toEqual([{ month: "2026-11", change: expect.closeTo(0.03) }]);
});
it("turns the marked-up summary into plain lines and keeps its links apart", () => {
  const s = readSummary(
    "Up",
    "### Movers\n**Works ([WRK](https://app.example/WRK))** rose **2.7%** to $80.26. [doc1](https://a.example/x) [doc2](https://www.b.example/y)\n\n- **Monday:** Data [doc1](https://a.example/x)\n\n### Empty\n\n*This is market analysis for educational purposes, not investment advice.*\n",
    "2026-12-24T00:00:00Z",
  );
  expect(s.parts).toEqual([{ title: "Movers", lines: ["Works (WRK) rose 2.7% to $80.26.", "Monday: Data"] }]);
  expect(s.sources.map((x) => x.host)).toEqual(["a.example", "b.example"]);
  expect([kindOf("MA"), kindOf("SOMETHING_NEW"), kindOf(null)]).toEqual(["Takeover", null, null]);
});
it("reads prices for one day only, so an old move is never shown as new", () => {
  const b = (c: number, t: string) => ({ c, t: `2026-12-${t}T05:00:00Z` });
  expect(
    parseSnapshots([
      JSON.stringify({
        AAA: { dailyBar: b(102, "24"), prevDailyBar: b(100, "23") },
        OLD: { dailyBar: b(9, "22"), prevDailyBar: b(8, "21") },
        NEW: { dailyBar: b(9, "24") },
      }),
      JSON.stringify({ GONE: null }),
    ]),
  ).toEqual({ day: "2026-12-24", list: [{ symbol: "AAA", price: 102, change: 0.02 }] });
  expect(() => parseSnapshots(['{"AAA":{"dailyBar":{"c":"x"}}}'])).toThrow(/schema changed/);
});
it("reads interest rates and monthly figures, and leaves out what is missing", () => {
  const entry = (d: string, ten: string) =>
    `<entry><content type="application/xml"><m:properties><d:NEW_DATE m:type="Edm.DateTime">${d}T00:00:00</d:NEW_DATE><d:BC_3MONTH m:type="Edm.Double">4.4</d:BC_3MONTH><d:BC_2YEAR m:type="Edm.Double">4.8</d:BC_2YEAR>${ten}</m:properties></content></entry>`;
  const feed = (x: string) => `<?xml version="1.0"?><feed xmlns:d="a" xmlns:m="b">${x}</feed>`;
  expect(parseYields(feed(entry("2026-12-01", "<d:BC_10YEAR>5.06</d:BC_10YEAR>") + entry("2026-12-02", "")))).toEqual([
    { date: "2026-12-01", short: 4.4, two: 4.8, ten: 5.06 },
  ]);
  // On the first day of a month there is nothing yet.
  expect(parseYields(feed("<title>x</title>"))).toEqual([]);
  expect(() => parseYields("<html><body>Sorry</body></html>")).toThrow(/no list/);
  const data = [
    { year: "2026", period: "M10", value: "4.1" },
    { year: "2026", period: "M11", value: "4.0" },
    { year: "2025", period: "M10", value: "-" },
    { year: "2025", period: "M13", value: "4.2" },
  ];
  const body = (status: string) => JSON.stringify({ status, Results: { series: [{ data }] } });
  expect(parseMonthly(body("REQUEST_SUCCEEDED"))).toEqual([
    { month: "2026-11", value: 4 },
    { month: "2026-10", value: 4.1 },
  ]);
  expect(() => parseMonthly(body("REQUEST_NOT_PROCESSED"))).toThrow(/refused/);
});
