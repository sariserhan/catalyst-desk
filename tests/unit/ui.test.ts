import { describe, expect, it } from "vitest";
import { EXAMPLE, toCsv, validateBars } from "@/domain/csv";
import { narrate } from "@/domain/narrate";
import { decodeFilter, encodeFilter, parseQuery, PRESETS } from "@/domain/search";
import { inIndustry, THEMES } from "@/domain/themes";
import { bootstrap, drawdown, summarize } from "@/domain/stats";
const T = "2026-09-16",
  q = (s: string) => parseQuery(s, T);
describe("search language", () => {
  it("turns each preset into filters", () => {
    expect(q(PRESETS[0]!).filter).toEqual({ maxMove: 0.02, stage: ["unverified", "reported"], family: ["contract"], sector: ["Defense"] });
    expect(q(PRESETS[1]!).filter).toEqual({ relation: ["second_order", "anticipation"], stage: ["unverified", "reported"] });
    expect(q(PRESETS[2]!).filter).toEqual({ stage: ["denied"], since: "2026-09-15" });
  });
  it("keeps plain text literal and explains what it cannot do", () => {
    expect(q('radar "exact phrase"').filter).toEqual({ text: 'radar "exact phrase"' });
    expect(q("contract leads with RSI over 70").unrecognized).toEqual(["with RSI over 70"]);
  });
  it("knows the narrower industries by their everyday names", () => {
    const s = (x: string) => q(`${x} leads`).filter.sector;
    expect(["chips", "biotech", "AI infrastructure", "space", "EV", "cybersecurity", "fintech", "energy"].map(s)).toEqual([
      ["Semiconductors"],
      ["Biotech"],
      ["AI infrastructure"],
      ["Space"],
      ["Electric vehicles"],
      ["Cybersecurity"],
      ["Fintech"],
      ["Energy"],
    ]);
    const tesla = { symbol: "TSLA", sector: "Consumer", industry: "SIC 3711" };
    expect(inIndustry(["Electric vehicles"], tesla)).toBe(true);
    expect(inIndustry(["Consumer"], tesla)).toBe(true);
    expect(inIndustry(["Fintech", "Space"], tesla)).toBe(false);
    expect(inIndustry(["Biotech"], { symbol: "ZZZ", sector: "Healthcare", industry: "SIC 2836" })).toBe(true);
    expect(inIndustry(["Biotech"], { symbol: "ZZZ", sector: "Healthcare", industry: "SIC 3841" })).toBe(false);
    for (const t of Object.values(THEMES)) expect(new Set(t.symbols).size).toBe(t.symbols?.length ?? 0);
  });
  it("rejects a tampered filter", () => {
    expect(decodeFilter(encodeFilter({ stage: ["denied"] }))).toEqual({ stage: ["denied"] });
    expect(decodeFilter(Buffer.from('{"stage":["x; drop table"]}').toString("base64url"))).toEqual({});
    expect(decodeFilter("%%%")).toEqual({});
  });
});
describe("files", () => {
  it("accepts the example and reports errors by line", () => {
    expect(validateBars(EXAMPLE, T)).toMatchObject({ errors: [], symbols: ["EXMPL"] });
    const h = EXAMPLE.split("\n")[0],
      line = (r: string) => validateBars(`${h}\n${r}`, T).errors[0];
    expect(line("A,09/14/2026,1,1,1,1,1,sip,split")).toMatch(/Line 2: date/);
    expect(line("A,2026-09-13,1,1,1,1,1,sip,split")).toMatch(/not a trading session/);
    expect(line("A,2026-09-14,1,1,2,1,1,sip,split")).toMatch(/contain/);
    expect(validateBars(`${h}\nA,2026-09-11,1,1,1,1,1,sip,split\nA,2026-09-14,1,1,1,1,1,iex,split`, T).errors[0]).toMatch(/mixes/);
  });
  it("neutralizes spreadsheet formulas but keeps numbers", () =>
    expect(toCsv([{ a: "=HYPERLINK(1)", b: -5, c: '@x,"y"' }])).toBe('a,b,c\r\n\'=HYPERLINK(1),-5,"\'@x,""y"""\r\n'));
});
it("measures results without overclaiming", () => {
  expect(
    summarize([
      { realized: 10, cost: 100, session: "a" },
      { realized: -5, cost: 100, session: "b" },
    ]),
  ).toMatchObject({ n: 2, total: 5, winRate: 0.5, expectancy: 2.5 });
  expect(drawdown([100, 110, 99])).toBeCloseTo(-0.1);
  expect(bootstrap([{ value: 1, group: "a" }])).toBeNull();
});
it("explains only stored results", () =>
  expect(
    narrate({
      symbol: "ZZ",
      state: "watching",
      stage: "reported",
      blockers: [{ code: "unconfirmed", kind: "wait", text: "No original primary record confirms this" }],
      components: [],
      plan: null,
    }),
  ).toMatchObject({ headline: "Watch ZZ. It does not qualify yet. No original primary record confirms this.", source: "rules" }));
