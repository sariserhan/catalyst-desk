import { describe, expect, it } from "vitest";
import { DEFAULTS as P } from "@/domain/config";
import { decide, type Facts, type MarketView } from "@/domain/decide";
import { extension, relativeVolume, swingHigh, typicalRange, type Bar } from "@/domain/measures";
import { barExit, buildPlan } from "@/domain/plan";
import { addTradingMinutes, etInstant, marketState, sessionFor, sessionsBetween } from "@/domain/time";

const bars = (n: number, range: number, close = 100): Bar[] =>
  Array.from({ length: n }, (_, i) => ({
    date: `d${String(i).padStart(3, "0")}`,
    open: close,
    high: close * (1 + range / 2),
    low: close * (1 - range / 2),
    close,
    volume: 1e6,
  }));
const facts: Facts = {
  materiality: 1,
  materialityRule: "",
  surprise: 1,
  surpriseRule: "",
  stage: "confirmed",
  direction: "positive",
  hasPrimary: true,
  accountable: true,
  independentRoots: 1,
  discredited: false,
  sessionsSinceNew: 0,
  milestoneSessions: null,
  expired: false,
};
const market: MarketView = {
  phase: "open",
  minutesSinceOpen: 90,
  minutesToClose: 300,
  bid: 49.98,
  ask: 50,
  quoteAgeS: 5,
  haltAgeMin: 1,
  halted: false,
  priorClose: 49.5,
  ma20: 48,
  extension: 0.25,
  relVolume: 2.2,
  spy: 0.01,
  sector: 0.01,
  eligible: true,
  eligibilityReasons: [],
  unresolvedAction: false,
  manipulation: false,
  binaryInHold: null,
  calendarCovered: true,
  observationOnly: false,
};
const planFor = (ask: number, n: number, swing: number | null) => {
  const r = buildPlan({ ask, n, swing, equity: 10_000, cash: 10_000 }, P);
  if ("reject" in r) throw new Error(r.reject);
  return r.plan;
};

describe("qualifying event", () => {
  it("matches the worked example", () => {
    const plan = planFor(50, 0.04, 54);
    expect(plan).toMatchObject({ r: 1.5, stop: 48.5, target: 53, shares: 16, limitedBy: "loss budget" });
    expect(plan.ratio).toBeGreaterThan(1.5);
    expect(decide(facts, market, plan, null, P).state).toBe("paper_candidate");
    const edge = buildPlan({ ask: plan.maxEntry, n: 0.04, swing: null, equity: 10_000, cash: 10_000, frozen: plan }, P);
    expect("plan" in edge && edge.plan.ratio).toBeCloseTo(1.5, 4);
  });
  it("counts fees once and rejects a size that cannot fit", () => {
    const r = buildPlan({ ask: 50, n: 0.04, swing: 54, equity: 10_000, cash: 10_000 }, { ...P, feePerSide: 1 });
    expect("plan" in r && r.plan.shares).toBe(14);
    expect(buildPlan({ ask: 5000, n: 0.04, swing: null, equity: 10_000, cash: 10_000 }, P)).toHaveProperty("reject");
  });
  it("labels a target with no prior high as an assumption with partial credit", () => {
    const d = decide(facts, market, planFor(50, 0.04, null), null, P);
    expect(d.opportunity.find((x) => x.key === "room")?.credit).toBe(0.5);
  });
});
it("already moved is extended however good the news is", () => {
  const x = extension(112, 100, 0.03)!;
  expect(x).toBeCloseTo(4, 8);
  expect(decide(facts, { ...market, bid: 111.95, ask: 112, extension: x }, planFor(112, 0.03, 130), null, P).state).toBe("extended");
});
describe("coverage degrades honestly", () => {
  const plan = planFor(50, 0.04, 54);
  it.each([
    ["stale quote", { quoteAgeS: 91 }, "data_unavailable"],
    ["crossed quote", { bid: 50.1 }, "data_unavailable"],
    ["absent halt check", { haltAgeMin: null }, "data_unavailable"],
    ["missing calendar", { phase: "unknown" }, "data_unavailable"],
    ["halted", { halted: true }, "avoid"],
    ["closed", { phase: "closed" }, "watching"],
    ["wide spread", { bid: 49.8 }, "avoid"],
    ["binary event", { binaryInHold: "Earnings inside the hold" }, "avoid"],
    ["near close", { minutesToClose: 30 }, "watching"],
  ] as const)("%s", (_n, change, state) => expect(decide(facts, { ...market, ...change } as MarketView, plan, null, P).state).toBe(state));
  it("gives unknowns no credit and does not rescale", () => {
    const d = decide(facts, { ...market, relVolume: null }, plan, null, P);
    expect([d.opportunityScore, d.opportunityCoverage]).toEqual([85, 85]);
  });
  it("keeps popular but unconfirmed claims out", () =>
    expect(decide({ ...facts, stage: "reported", hasPrimary: false, independentRoots: 9 }, market, plan, null, P).state).toBe("watching"));
  it("rejects a denied claim", () => expect(decide({ ...facts, stage: "denied", discredited: true }, market, plan, null, P).state).toBe("avoid"));
});
describe("measures", () => {
  it("needs 21 sound sessions", () => {
    expect(typicalRange(bars(20, 0.03))).toBeNull();
    expect(typicalRange(bars(21, 0.03))).toBeCloseTo(0.03, 8);
    const bad = bars(21, 0.03);
    bad[4]!.low = 0;
    expect(typicalRange(bad)).toBeNull();
  });
  it("ignores an unconfirmed swing", () => {
    const b = bars(20, 0.02);
    b[18]!.high = 110;
    expect(swingHigh(b, 100)).toBeNull();
    b[10]!.high = 108;
    expect(swingHigh(b, 102)?.price).toBe(108);
  });
  it("never mixes feeds in relative volume", () => {
    const at = (date: string, feed: string, cum: number) => ({ date, feed, barMinutes: 15, elapsed: 60, cum, complete: true });
    const prior = Array.from({ length: 12 }, (_, i) => at(`2026-01-${10 + i}`, "sip", 100));
    expect(relativeVolume(at("2026-02-02", "sip", 250), prior, 10)).toBe(2.5);
    expect(relativeVolume(at("2026-02-02", "iex", 250), prior, 10)).toBeNull();
  });
});
describe("bar exits", () => {
  it("uses the worse price on a gap and adverse-first when ambiguous", () => {
    expect(barExit({ open: 47, high: 49, low: 46 }, 48.5, 53)).toMatchObject({ reason: "stop", price: 47 });
    expect(barExit({ open: 50, high: 54, low: 48 }, 48.5, 53)).toMatchObject({ reason: "stop", price: 48.5, ambiguous: true });
  });
});
describe("exchange time", () => {
  it("handles holidays, early closes and DST", () => {
    for (const d of ["2026-04-03", "2026-07-03", "2026-11-26", "2026-12-25", "2027-01-01", "2026-05-25"]) expect(sessionFor(d), d).toBeNull();
    expect(sessionFor("2026-11-27")?.earlyClose).toBe(true);
    expect(sessionFor("2026-12-24")?.closeAt.toISOString()).toBe("2026-12-24T18:00:00.000Z");
    expect(etInstant("2026-03-06", 9, 30).toISOString()).toBe("2026-03-06T14:30:00.000Z");
    expect(etInstant("2026-03-09", 9, 30).toISOString()).toBe("2026-03-09T13:30:00.000Z");
  });
  it("does not assume a weekday is open and skips closed periods", () => {
    const s = sessionsBetween("2026-11-23", "2026-12-04");
    expect(marketState(etInstant("2026-11-26", 11), s).phase).toBe("closed");
    expect(marketState(etInstant("2027-11-24", 11), s).phase).toBe("unknown");
    expect(addTradingMinutes(etInstant("2026-11-27", 12, 30), 60, s)?.toISOString()).toBe(etInstant("2026-11-30", 10).toISOString());
  });
});
