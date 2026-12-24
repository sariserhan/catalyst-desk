import { describe, expect, it } from "vitest";
import { outlook } from "@/domain/outlook";
/** Repeatable noise, so the measured coverage does not change from run to run. */
function walk(n: number, daily: number, seed = 7, drift = 0) {
  let s = seed,
    price = 100;
  const u = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: n }, (_, i) => {
    price *= Math.exp(drift + daily * Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()));
    return { date: `d${i}`, close: price };
  });
}
const ahead = ["a", "b", "c", "d", "e", "f"];
describe("range for the next five sessions", () => {
  it("widens each session, around the last close, with the 50% range inside the 80% range", () => {
    const bars = walk(106, 0.02),
      o = outlook(bars, ahead)!;
    expect(o.steps.map((s) => s.date)).toEqual(["a", "b", "c", "d", "e"]);
    o.steps.forEach((s, i) => {
      expect(s.low80 < s.low50 && s.low50 < o.from.price && o.from.price < s.high50 && s.high50 < s.high80).toBe(true);
      if (i) expect(s.high80 - s.low80).toBeGreaterThan(o.steps[i - 1]!.high80 - o.steps[i - 1]!.low80);
      // Up and down are equally far in percentage terms, whatever the past trend.
      expect(Math.log(s.high80 / o.from.price)).toBeCloseTo(-Math.log(s.low80 / o.from.price), 9);
    });
  });
  it("follows how much the stock moves", () => {
    const wide = (d: number) => {
      const o = outlook(walk(106, d), ahead)!;
      return o.steps[4]!.high80 / o.from.price - 1;
    };
    expect(wide(0.04)).toBeGreaterThan(wide(0.01) * 3);
  });
  it("counts past periods using only what was known before each", () => {
    let periods = 0,
      in80 = 0,
      in50 = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const t = outlook(walk(106, 0.02, seed * 7919), ahead)!.tested;
      expect(t.periods).toBe(61);
      periods += t.periods;
      in80 += t.in80;
      in50 += t.in50;
    }
    expect(in80 / periods).toBeGreaterThan(0.78);
    expect(in80 / periods).toBeLessThan(0.9);
    expect(in50 / periods).toBeGreaterThan(0.45);
    expect(in50 / periods).toBeLessThan(0.6);
    // A jump on the last day cannot change how earlier periods were judged, except the one that ends on it.
    const calm = walk(106, 0.01),
      jump = calm.map((b, i) => (i === 105 ? { ...b, close: b.close * 1.5 } : b)),
      a = outlook(calm, ahead)!.tested,
      b = outlook(jump, ahead)!.tested;
    expect(a.in80 - b.in80).toBeLessThanOrEqual(1);
  });
  it("gives nothing without enough sound history", () => {
    expect(outlook(walk(59, 0.02), ahead)).toBeNull();
    expect(outlook(walk(106, 0.02), ["a"])).toBeNull();
    expect(outlook(walk(106, 0), ahead)).toBeNull();
    expect(outlook([...walk(105, 0.02), { date: "x", close: 0 }], ahead)).toBeNull();
  });
});
