import Decimal from "decimal.js";
import type { Params } from "./config";
const D = (x: Decimal.Value) => new Decimal(x);
export interface Plan {
  reference: number;
  r: number;
  stop: number;
  target: number;
  targetBasis: "swing_high" | "swing_beyond_2r" | "scenario";
  entry: number;
  stopFill: number;
  targetFill: number;
  shares: number;
  netRisk: number;
  netReward: number;
  ratio: number;
  maxEntry: number;
  limitedBy: string;
}
export interface PlanInput {
  ask: number;
  n: number;
  swing: number | null;
  equity: number;
  cash: number;
  frozen?: { stop: number; target: number; r: number; targetBasis: Plan["targetBasis"] };
}

/** All currency arithmetic is decimal. Returns a reason instead of a plan when nothing valid fits. */
export function buildPlan(i: PlanInput, p: Params): { plan: Plan } | { reject: string } {
  if (!(i.ask > 0) || !(i.n > 0)) return { reject: "no usable price or range" };
  const P = D(i.ask),
    slip = D(p.slippageBps).div(10_000),
    fee = D(p.feePerSide);
  const r = i.frozen ? D(i.frozen.r) : P.mul(i.n).mul(p.stopMultiple);
  const stop = i.frozen ? D(i.frozen.stop) : P.sub(r),
    far = P.add(r.mul(p.targetR));
  const target = i.frozen ? D(i.frozen.target) : i.swing !== null && i.swing > i.ask ? Decimal.min(far, i.swing) : far;
  const basis = i.frozen?.targetBasis ?? (i.swing === null || i.swing <= i.ask ? "scenario" : D(i.swing).lt(far) ? "swing_high" : "swing_beyond_2r");
  const E = P.mul(slip.add(1)),
    L = stop.mul(D(1).sub(slip)),
    G = target.mul(D(1).sub(slip));
  const unitRisk = E.sub(L);
  if (stop.lte(0) || unitRisk.lte(0) || P.lte(stop)) return { reject: "risk per share is not positive" };
  const fees = fee.mul(2);
  const caps: [string, Decimal][] = [
    ["available cash", D(i.cash).sub(fee).div(E)],
    ["exposure cap", D(i.equity).mul(p.maxExposure).sub(fee).div(E)],
    ["loss budget", D(i.equity).mul(p.riskPerTrade).sub(fees).div(unitRisk)],
  ];
  const [limitedBy, most] = caps.reduce((a, b) => (b[1].lt(a[1]) ? b : a));
  const shares = Math.max(0, most.floor().toNumber());
  if (shares < 1) return { reject: `no whole share fits the ${limitedBy}` };
  const risk = unitRisk.mul(shares).add(fees),
    reward = G.sub(E).mul(shares).sub(fees),
    f = fees.div(shares);
  // Highest ask for which net reward / net risk still meets the minimum under this stop and target.
  const maxEntry = G.sub(f).add(L.sub(f).mul(p.minRewardRisk)).div(D(1).add(p.minRewardRisk)).div(slip.add(1));
  const n = (d: Decimal) => d.toDecimalPlaces(6).toNumber();
  return {
    plan: {
      reference: i.ask,
      r: n(r),
      stop: n(stop),
      target: n(target),
      targetBasis: basis,
      entry: n(E),
      stopFill: n(L),
      targetFill: n(G),
      shares,
      netRisk: n(risk),
      netReward: n(reward),
      ratio: n(reward.div(risk)),
      maxEntry: n(maxEntry),
      limitedBy,
    },
  };
}
export const slipped = (side: "buy" | "sell", price: number, bps: number) =>
  D(price)
    .mul(
      D(1).add(
        D(bps)
          .div(10_000)
          .mul(side === "buy" ? 1 : -1),
      ),
    )
    .toDecimalPlaces(6)
    .toNumber();
export const realized = (entry: number, exit: number, shares: number, fees: number) => D(exit).sub(entry).mul(shares).sub(fees).toDecimalPlaces(6).toNumber();
/** Exact cash movement for a fill, as text so no float reaches the ledger. */
export const cashFlow = (side: "buy" | "sell", price: number, shares: number, fee: number) =>
  D(price)
    .mul(shares)
    .mul(side === "buy" ? -1 : 1)
    .sub(fee)
    .toFixed(6);
/** One bar against both boundaries. A gap fills at the open; both touched means adverse first. */
export function barExit(bar: { open: number; high: number; low: number }, stop: number, target: number) {
  if (bar.open <= stop) return { reason: "stop" as const, price: bar.open, ambiguous: false };
  const s = bar.low <= stop,
    t = bar.high >= target;
  if (s) return { reason: "stop" as const, price: stop, ambiguous: t };
  if (t) return { reason: "target" as const, price: bar.open >= target ? bar.open : target, ambiguous: false };
  return null;
}
