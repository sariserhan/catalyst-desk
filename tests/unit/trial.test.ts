import { describe, expect, it } from "vitest";
import { preferred } from "@/domain/measures";
import { judge, trials, type Pick } from "@/domain/trial";
const at = (d: string) => new Date(`${d}T15:00:00Z`),
  configs = [
    { id: "1", created_at: at("2026-06-01") },
    { id: "2", created_at: at("2026-09-01") },
  ];
describe("testing a rule change on unseen sessions", () => {
  it("seals 20 sessions that start after the change, plus three for the last returns", () => {
    const [t] = trials(configs, at("2026-09-10"), new Set());
    expect(t).toMatchObject({ id: "2", previous: "1", status: "sealed" });
    expect(t!.from.toISOString().slice(0, 10)).toBe("2026-09-02");
    expect(t!.to.toISOString().slice(0, 10)).toBe("2026-09-30");
    expect(t!.opensAt.toISOString().slice(0, 10)).toBe("2026-10-05");
    expect(trials(configs, at("2026-10-06"), new Set())[0]!.status).toBe("complete");
    expect(trials(configs, at("2026-09-10"), new Set(["2"]))[0]!.status).toBe("opened");
    expect(trials([...configs, { id: "3", created_at: at("2026-09-08") }], at("2026-09-10"), new Set()).map((x) => x.status)).toEqual(["cut short", "sealed"]);
    expect(trials(configs.slice(0, 1), at("2026-09-10"), new Set())).toEqual([]);
  });
  it("settles nothing on a small sample and ignores ideas from outside the period", () => {
    const [t] = trials(configs, at("2026-12-01"), new Set()),
      many = (config: string, month: string, excess: number): Pick[] =>
        Array.from({ length: 40 }, (_, i) => ({ config, at: at(`2026-${month}-${String(3 + (i % 25)).padStart(2, "0")}`), excess: excess + (i % 5) / 1000 }));
    expect(judge(t!, [{ config: "2", at: at("2026-09-03"), excess: 0.4 }]).verdict).toMatch(/Too few/);
    expect(judge(t!, [...many("1", "07", 0), ...many("2", "09", 0.05)]).verdict).toMatch(/^Better/);
    expect(judge(t!, [...many("1", "07", 0), ...many("2", "09", 0)]).verdict).toMatch(/overlap/);
    expect(judge(t!, many("2", "11", 0.05)).now.n).toBe(0);
  });
});
it("treats a missing or old market value as unknown", () => {
  const p = (marketCap: number | null, capAsOf: string | null, range: number | null = 0.03) => preferred({ marketCap, capAsOf, range }, "2026-12-24");
  expect(p(5e9, "2026-12-20")).toEqual({ marketCap: 5e9, capOk: true, rangeOk: true });
  expect(p(1e9, "2026-12-20").capOk).toBe(false);
  expect(p(5e9, "2026-11-01")).toMatchObject({ marketCap: null, capOk: null });
  expect(p(null, "2026-12-20", 0.08)).toEqual({ marketCap: null, capOk: null, rangeOk: false });
});
