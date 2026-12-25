import { describe, expect, it } from "vitest";
import { compare, drift, isWord, moodFrom, moodOf, rank, type Talked } from "@/domain/talk";
const row = (symbol: string, o: Partial<Talked> = {}): Talked => ({
  symbol,
  reddit: null,
  reddit_average: null,
  reddit_yesterday: null,
  mentions: null,
  usual: null,
  ...o,
});
describe("how unusual the talk is", () => {
  it("puts a small stock that jumped above a famous one that did not", () => {
    const { loud, normal } = rank([row("NVDA", { mentions: 900, usual: 850 }), row("XRX", { mentions: 60, usual: 15 })]);
    expect(loud.map((r) => r.symbol)).toEqual(["XRX"]);
    expect(loud[0]!.times).toBe(4);
    expect(normal.map((r) => r.symbol)).toEqual(["NVDA"]);
  });
  it("never lets a handful of posts lead", () => {
    expect(rank([row("AAA", { reddit: 9, reddit_yesterday: 1 })])).toEqual({ loud: [], normal: [] });
    expect(compare(12, 1, null).times).toBe(12 / 5);
  });
  it("does not rank Reddit counts of tickers that are everyday words, but keeps their other count", () => {
    expect(isWord("DTE") && isWord("IT") && !isWord("NVDA")).toBe(true);
    expect(rank([row("IT", { reddit: 80, reddit_yesterday: 10 })]).loud).toEqual([]);
    expect(rank([row("NOW", { reddit: 80, reddit_yesterday: 10, mentions: 40, usual: 20 })]).loud[0]).toMatchObject({ onReddit: null, times: 2 });
  });
  it("takes out a day on which everybody talks more", () => {
    const rows = ["AAA", "BBB", "CCC", "DDD"].map((s) => row(s, { reddit: 60, reddit_yesterday: 20 }));
    expect(rank(rows).loud).toEqual([]);
    expect(rank([...rows, row("EEE", { reddit: 300, reddit_yesterday: 20 })]).loud.map((r) => r.symbol)).toEqual(["EEE"]);
  });
  it("prefers the stock's own average to yesterday, and says when there is nothing to compare with", () => {
    expect(compare(30, 10, 28)).toMatchObject({ before: 10, basis: "average", times: 3 });
    expect(compare(30, null, 15)).toMatchObject({ basis: "yesterday", times: 2 });
    expect(compare(30, null, null)).toMatchObject({ basis: "none", times: null });
    expect(rank([row("AAA", { reddit: 30 })]).normal[0]!.times).toBeNull();
  });
});
it("reads the mood without inventing one", () => {
  expect(["Strong Bullish", "Slightly Bearish", "Neutral", null, "Odd"].map(moodOf)).toEqual(["hopeful", "worried", "mixed", null, null]);
  expect([0.5, -0.5, 0].map(moodFrom)).toEqual(["hopeful", "worried", "mixed"]);
  expect(drift([...Array(14).fill(0), ...Array(7).fill(30)])).toMatchObject({ way: "up", week: 30, before: 0 });
  expect(drift([...Array(14).fill(0), ...Array(7).fill(5)])!.way).toBe("flat");
  expect(drift([null, null, 4, 5])).toBeNull();
});
