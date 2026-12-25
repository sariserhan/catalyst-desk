import { describe, expect, it } from "vitest";
import { gatherResults, judge, mergeResults, reaction, weekOf, type Result } from "@/domain/results";
const r = (symbol: string, date: string, expected: number, actual: number, when: Result["when"] = "after"): Result => ({
  symbol,
  name: symbol,
  date,
  when,
  quarter: null,
  expected,
  actual,
});
it("says beat or miss, and by how much of what was expected", () => {
  const of = (expected: number, actual: number) => {
    const j = judge({ expected, actual });
    return [j.verdict, j.by === null ? null : +j.by.toFixed(3)];
  };
  expect(of(4.05, 4.96)).toEqual(["Beat", 0.225]);
  expect(of(1.41, 0.79)).toEqual(["Miss", -0.44]);
  // A smaller loss than feared is a beat.
  expect(of(-0.6, -0.5)).toEqual(["Beat", 0.167]);
  expect(of(-0.4, -0.58)).toEqual(["Miss", -0.45]);
  expect(of(1.2, 1.2)).toEqual(["In line", 0]);
  // From a loss to a profit, or against almost nothing, a percentage says nothing.
  expect(of(-0.05, 0.1)).toEqual(["Beat", null]);
  expect(of(0.004, 0.1)).toEqual(["Beat", null]);
});
it("trusts the first source, fills in from the second and shows where they disagree", () => {
  const all = mergeResults(
    [r("NDSN", "2026-12-15", 3.46, 3.52), { ...r("MU", "2026-12-17", 38.5, 39.93), when: null }],
    [r("NDSN", "2026-12-15", 3.53, 3.52), r("MU", "2026-12-17", 39.49, 39.93), r("ZZ", "2026-12-16", 1, 2)],
  );
  expect(all.map((x) => [x.symbol, x.verdict, x.disputed, x.when])).toEqual([
    ["MU", "Beat", false, "after"],
    ["ZZ", "Beat", false, "after"],
    ["NDSN", "Beat", true, "after"],
  ]);
});
it("keeps three weeks and lets a corrected figure replace the old one", () => {
  const kept = gatherResults(
    [r("OLD", "2026-11-30", 1, 1), r("A", "2026-12-20", 1, 1)],
    [r("A", "2026-12-20", 1, 3), r("LATER", "2026-12-28", 1, 1)],
    "2026-12-25",
  );
  expect(kept).toEqual([r("A", "2026-12-20", 1, 3)]);
});
describe("the price's answer", () => {
  const closes = [
    { day: "2026-12-16", close: 100 },
    { day: "2026-12-17", close: 110 },
    { day: "2026-12-18", close: 99 },
  ];
  it("starts at the last price before the report", () => {
    expect(reaction({ date: "2026-12-17", when: "after" }, closes)).toBeCloseTo(-0.1);
    expect(reaction({ date: "2026-12-17", when: "before" }, closes)).toBeCloseTo(0.1);
  });
  it("is unknown until it has happened, or when the time of day is unknown", () => {
    expect(reaction({ date: "2026-12-18", when: "after" }, closes)).toBeNull();
    expect(reaction({ date: "2026-12-16", when: "before" }, closes)).toBeNull();
    expect(reaction({ date: "2026-12-17", when: null }, closes)).toBeNull();
    expect(reaction({ date: "2026-12-17", when: "after" }, [])).toBeNull();
    // A gap in the prices is not the answer to this report.
    expect(reaction({ date: "2026-12-10", when: "before" }, [{ day: "2026-12-01", close: 5 }, ...closes])).toBeNull();
  });
});
it("shows the working week, and on a weekend the one to come", () => {
  expect(weekOf("2026-12-25")).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]);
  expect([weekOf("2026-12-26")[0], weekOf("2026-12-27")[0], weekOf("2026-12-28")[0], weekOf("2026-12-25", 1)[0]]).toEqual(Array(4).fill("2026-12-28"));
});
