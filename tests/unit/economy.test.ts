import { expect, it } from "vitest";
import { backdrop, families, leanOf, moved, RELEASES, swings, type Economy } from "@/domain/economy";
import { sessionFor } from "@/domain/time";
import { parseCash, parseCloses, parseFed, parseHoldings, parseParked, parseReal } from "@/providers/market";
const months = (value: (k: number) => number, n = 26) =>
    Array.from({ length: n }, (_, k) => ({ month: new Date(Date.UTC(2026, 10 - k, 1)).toISOString().slice(0, 7), value: value(k) })),
  read = (e: Economy, family: string, name: string) =>
    families(e)
      .find((f) => f.key === family)!
      .readings.find((r) => r.name === name);
it("reads prices against a year before, with limits on both sides", () => {
  const rate = (yearly: number) => read({ prices: months((k) => 300 * (1 + yearly) ** (-k / 12)) }, "inflation", "Consumer prices")!;
  expect([rate(0.02), rate(0.03), rate(0.05)].map((r) => [r.value, r.lean])).toEqual([
    ["+2.0%", 1],
    ["+3.0%", 0],
    ["+5.0%", -1],
  ]);
});
it("turns against shares when short loans pay more than long ones", () => {
  const at = (short: number) => read({ rates: [{ date: "2026-12-24", short, two: 4, ten: 4.2 }] }, "bonds", "Long loans against short ones")!.lean;
  expect([at(3.5), at(4), at(4.5)]).toEqual([1, 0, -1]);
});
it("compares with the reading a month before, and says nothing when that is missing", () => {
  const e = (then: string): Economy => ({
    rates: [
      { date: then, short: 4, two: 3.5, ten: 4 },
      { date: "2026-12-24", short: 4, two: 3.5, ten: 4.4 },
    ],
  });
  expect(read(e("2026-11-25"), "rates", "10-year government loan")).toMatchObject({ note: "+0.40 points in a month", lean: -1 });
  expect(read(e("2026-09-01"), "rates", "10-year government loan")).toBeUndefined();
  expect(read(e("2026-12-20"), "rates", "10-year government loan")).toBeUndefined();
});
it("leaves out a month the bureau never measured instead of using its neighbor", () => {
  const list = months(() => 7000).filter((x) => x.month !== "2026-08");
  expect(read({ openings: list }, "leading", "Open jobs")).toBeUndefined();
  expect(read({ openings: months((k) => 7000 + k * 100) }, "leading", "Open jobs")).toMatchObject({ value: "7.0 million", lean: -1 });
});
it("counts jobs in thousands and warns when unemployment has clearly risen", () => {
  expect(read({ jobs: months((k) => 159_000 - k * 120) }, "now", "New jobs")).toMatchObject({ value: "+120,000 a month", lean: 1 });
  expect(read({ jobless: months((k) => (k < 3 ? 4.8 : 4.2)) }, "now", "People looking for work")!.lean).toBe(-1);
  expect(read({ jobless: months(() => 4.2) }, "now", "People looking for work")!.lean).toBe(1);
});
it("measures a month of a fund's price and how wildly it swung", () => {
  const close = Array.from({ length: 30 }, (_, k) => 100 + (k % 2)),
    funds = { days: close.map((_, k) => `d${k}`), close: { SPY: close, OUT: close.map((x, k) => (k === 29 ? null : x)) } };
  expect(moved(funds, "SPY")).toBeCloseTo(1);
  expect([moved(funds, "OUT"), moved(funds, "NONE"), swings({ days: [], close: { SPY: [1, 2] } })]).toEqual([null, null, null]);
  expect(swings(funds)).toBeGreaterThan(15);
});
it("gives one word only when enough families were read, and never counts share prices as a cause", () => {
  expect([leanOf([1, 1, -1]), leanOf([1, 0]), leanOf([1, -1]), leanOf([-1, -1, 0]), leanOf([])]).toEqual([1, 1, 0, -1, null]);
  expect(backdrop(families({}))).toBeNull();
  const f = (lean: 1 | 0 | -1, counts = true) => ({ key: "", name: "", about: "", source: { name: "", url: "" }, readings: [], lean, counts });
  expect(backdrop([f(1), f(1), f(1), f(0), f(-1), f(-1, false), f(-1, false)])).toEqual({ lean: 1, good: 3, bad: 1, flat: 1 });
  expect(backdrop([f(1), f(1), f(1), f(1), f(1, false)])).toBeNull();
});
it("holds official dates that all fall on trading days, without the meeting that decides nothing", () => {
  const fed = RELEASES.filter((r) => r.what === "Central bank decision").map((r) => r.date);
  expect(fed).toEqual(["2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-11-17"]);
  expect(RELEASES).toHaveLength(12 * 5 + 7);
  expect(RELEASES.filter((r) => [0, 6].includes(new Date(`${r.date}T00:00:00Z`).getUTCDay()))).toEqual([]);
  expect(sessionFor("2027-01-27")).toBeTruthy();
});
it("reads the official answers", () => {
  expect(
    parseFed(
      '{"refRates":[{"effectiveDate":"2026-12-22","type":"EFFR","percentRate":4.14,"targetRateFrom":4.0,"targetRateTo":4.25},{"effectiveDate":"2026-12-23","percentRate":4.13,"targetRateFrom":4.0,"targetRateTo":4.25}]}',
    )[0],
  ).toEqual({ date: "2026-12-23", rate: 4.13, low: 4, high: 4.25 });
  expect(
    parseParked(
      '{"repo":{"operations":[{"operationDate":"2026-12-18","totalAmtAccepted":1000000000},{"operationDate":"2026-12-18","totalAmtAccepted":500000000},{"operationDate":"2026-12-21","totalAmtAccepted":296000000}]}}',
    ),
  ).toEqual([
    { date: "2026-12-21", value: 0.3 },
    { date: "2026-12-18", value: 1.5 },
  ]);
  expect(parseHoldings('{"soma":{"summary":[{"asOfDate":"2026-12-16","total":"6250500000000.00"},{"asOfDate":"2026-12-23","total":""}]}}')).toEqual([
    { date: "2026-12-16", value: 6250.5 },
  ]);
  expect(parseCash('{"data":[{"record_date":"2026-12-23","open_today_bal":"872525"},{"record_date":"2026-12-22","open_today_bal":"null"}]}')).toEqual([
    { date: "2026-12-23", value: 872.5 },
  ]);
  expect(
    parseReal(
      '<feed><entry><content><m:properties><d:NEW_DATE m:type="Edm.DateTime">2026-12-24T00:00:00</d:NEW_DATE><d:TC_10YEAR m:type="Edm.Double">2.87</d:TC_10YEAR></m:properties></content></entry></feed>',
    ),
  ).toEqual([{ date: "2026-12-24", ten: 2.87 }]);
  const bar = (d: string, c: number) => ({ t: `2026-12-${d}T05:00:00Z`, c });
  expect(parseCloses(JSON.stringify({ bars: { SPY: [bar("22", 1), bar("23", 2), bar("24", 3)], USO: [bar("22", 5), bar("24", 6)] } }), "2026-12-23")).toEqual({
    days: ["2026-12-22", "2026-12-23"],
    close: { SPY: [1, 2], USO: [5, null] },
  });
});
