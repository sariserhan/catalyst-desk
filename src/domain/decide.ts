import type { Params } from "./config";
import type { Plan } from "./plan";
export type Credit = 0 | 0.5 | 1 | null;
export interface Component {
  key: string;
  label: string;
  weight: number;
  credit: Credit;
  rule: string;
  tone: "supports" | "adverse" | "neutral" | "unknown";
}
export type State = "avoid" | "data_unavailable" | "extended" | "watching" | "paper_candidate" | "no_setup";
export interface Blocker {
  code: string;
  kind: "reject" | "data" | "extended" | "wait";
  text: string;
}
export interface Facts {
  materiality: Credit;
  materialityRule: string;
  surprise: Credit;
  surpriseRule: string;
  stage: string;
  direction: string;
  hasPrimary: boolean;
  accountable: boolean;
  independentRoots: number;
  discredited: boolean;
  sessionsSinceNew: number | null;
  milestoneSessions: number | null;
  expired: boolean;
  adverse?: string | null;
}
export interface MarketView {
  phase: "open" | "closed" | "unknown";
  minutesSinceOpen: number | null;
  minutesToClose: number | null;
  bid: number | null;
  ask: number | null;
  quoteAgeS: number | null;
  haltAgeMin: number | null;
  halted: boolean;
  priorClose: number | null;
  ma20: number | null;
  extension: number | null;
  relVolume: number | null;
  spy: number | null;
  sector: number | null;
  eligible: boolean | null;
  eligibilityReasons: string[];
  unresolvedAction: boolean;
  manipulation: boolean;
  binaryInHold: string | null;
  calendarCovered: boolean;
  observationOnly: boolean;
}
const c = (key: string, label: string, weight: number, credit: Credit, rule: string): Component => ({
  key,
  label,
  weight,
  credit,
  rule,
  tone: credit === null ? "unknown" : credit === 1 ? "supports" : credit === 0 ? "adverse" : "neutral",
});
const tier = (x: number | null, full: (x: number) => boolean, part: (x: number) => boolean): Credit => (x === null ? null : full(x) ? 1 : part(x) ? 0.5 : 0);

export function catalystComponents(f: Facts): Component[] {
  const confirmed = f.stage === "confirmed" && f.hasPrimary;
  return [
    c("significance", "Economic significance", 25, f.materiality, f.materialityRule),
    c(
      "credibility",
      "Credibility",
      20,
      f.discredited ? 0 : confirmed ? 1 : f.accountable ? 0.5 : 0,
      f.discredited ? "Denied or discredited" : confirmed ? "Direct primary record" : f.accountable ? "Attributed accountable report" : "Unverified claim",
    ),
    c("surprise", "Surprise", 20, f.surprise, f.surpriseRule),
    c(
      "support",
      "Independent support",
      15,
      f.discredited ? 0 : f.independentRoots >= 2 ? 1 : f.independentRoots === 1 ? 0.5 : 0,
      `${f.independentRoots} independent root${f.independentRoots === 1 ? "" : "s"}`,
    ),
    c(
      "relevance",
      "Time relevance",
      10,
      f.expired
        ? 0
        : f.sessionsSinceNew !== null && f.sessionsSinceNew <= 1
          ? 1
          : f.milestoneSessions !== null && f.milestoneSessions >= 0 && f.milestoneSessions <= 10
            ? 1
            : f.sessionsSinceNew === null
              ? null
              : 0.5,
      f.expired ? "Expired" : "Current development or dated milestone",
    ),
    c(
      "freshness",
      "Freshness",
      10,
      tier(
        f.sessionsSinceNew,
        (x) => x <= 1,
        (x) => x <= 3,
      ),
      f.sessionsSinceNew === null
        ? "Publication time unknown"
        : f.sessionsSinceNew === 0
          ? "New material fact this session"
          : `${f.sessionsSinceNew} session${f.sessionsSinceNew === 1 ? "" : "s"} since a new material fact`,
    ),
  ];
}
export function opportunityComponents(m: MarketView, plan: Plan | null): Component[] {
  const mid = m.bid !== null && m.ask !== null ? (m.bid + m.ask) / 2 : null;
  const gross = plan ? (plan.target - plan.reference) / plan.r : null;
  const above = mid === null || m.priorClose === null || m.ma20 === null ? null : Number(mid > m.priorClose) + Number(mid > m.ma20);
  const market = m.spy === null || m.sector === null ? null : Number(m.spy > 0) + Number(m.sector > 0);
  const room = tier(
    gross,
    (x) => x >= 2 - 1e-6,
    (x) => x >= 1.5,
  );
  return [
    c(
      "room",
      "Room to a defined target",
      25,
      plan?.targetBasis === "scenario" && room === 1 ? 0.5 : room,
      plan?.targetBasis === "scenario"
        ? "Mechanical target with no prior high above: an assumption"
        : gross === null
          ? "No plan available"
          : `${gross.toFixed(2)} planned risk units`,
    ),
    c(
      "downside",
      "Downside exposure",
      20,
      !plan ? null : m.binaryInHold ? 0 : m.calendarCovered ? 1 : 0.5,
      m.binaryInHold ?? (m.calendarCovered ? "Clear invalidation, no known event conflict" : "Clear invalidation, forward calendar incomplete"),
    ),
    c(
      "extension",
      "Extension",
      20,
      tier(
        m.extension,
        (x) => x < 0.5,
        (x) => x < 1.5,
      ),
      m.extension === null ? "No reliable baseline" : `${m.extension.toFixed(2)}× typical range`,
    ),
    c(
      "volume",
      "Relative volume",
      15,
      tier(
        m.relVolume,
        (x) => x >= 2,
        (x) => x >= 1,
      ),
      m.relVolume === null ? "Not comparable" : `${m.relVolume.toFixed(2)}× the usual by this minute`,
    ),
    c(
      "structure",
      "Price structure",
      10,
      tier(
        above,
        (x) => x === 2,
        (x) => x === 1,
      ),
      above === null ? "Unavailable" : `Above ${above} of prior close and 20-day average`,
    ),
    c(
      "market",
      "Market support",
      10,
      tier(
        market,
        (x) => x === 2,
        (x) => x === 1,
      ),
      market === null ? "Unavailable" : `${market} of SPY and sector positive`,
    ),
  ];
}
export const score = (cs: Component[]) => ({
  score: cs.reduce((a, x) => a + x.weight * (x.credit ?? 0), 0),
  coverage: cs.reduce((a, x) => a + (x.credit === null ? 0 : x.weight), 0),
});

/** Market-side checks shared by candidates, fills and every shadow policy. */
export function marketBlockers(m: MarketView, p: Params): Blocker[] {
  const b: Blocker[] = [],
    add = (when: boolean, code: string, kind: Blocker["kind"], text: string) => {
      if (when) b.push({ code, kind, text });
    };
  add(m.eligible === false, "ineligible", "reject", `Not eligible: ${m.eligibilityReasons.join("; ")}`);
  add(m.eligible === null, "eligibility_missing", "data", "The daily check that this stock is safe enough to trade has not run for it");
  add(m.unresolvedAction, "corporate_action", "reject", "Unhandled corporate action");
  add(m.manipulation, "manipulation", "reject", "Credible manipulation concern");
  add(m.halted, "halted", "reject", "Trading is halted");
  add(m.phase === "unknown", "calendar", "data", "Exchange calendar unavailable");
  add(m.phase === "closed", "closed", "wait", "The market is closed");
  add(m.minutesSinceOpen !== null && m.minutesSinceOpen < p.openBufferMin, "opening", "wait", `Within ${p.openBufferMin} minutes of the open`);
  add(m.minutesToClose !== null && m.minutesToClose <= p.closeBufferMin, "closing", "wait", `Within ${p.closeBufferMin} minutes of the close`);
  if (m.bid === null || m.ask === null || m.quoteAgeS === null) add(true, "quote_missing", "data", "There is no current price");
  else {
    add(m.quoteAgeS < 0 || m.quoteAgeS > p.quoteMaxAgeS, "quote_stale", "data", `Quote is ${Math.round(m.quoteAgeS)}s old`);
    add(m.bid <= 0 || m.ask <= m.bid, "quote_crossed", "data", "Bid and ask are crossed, locked or not positive");
    add(
      m.ask > m.bid && (m.ask - m.bid) / ((m.ask + m.bid) / 2) > p.maxSpread + 1e-9,
      "spread",
      "reject",
      "The gap between the buying and selling price is too wide",
    );
  }
  add(m.haltAgeMin === null || m.haltAgeMin > p.haltMaxAgeMin, "halt_check", "data", "No recent halt check");
  add(m.extension === null, "baseline", "data", "The price just before the news is not known");
  add(m.extension !== null && m.extension >= p.extensionLimit, "extended", "extended", `Already moved ${m.extension?.toFixed(1)}× a typical day`);
  add(m.binaryInHold !== null, "binary_event", "reject", m.binaryInHold ?? "");
  return b;
}
export function decide(f: Facts, m: MarketView, plan: Plan | null, planReject: string | null, p: Params) {
  const catalyst = catalystComponents(f),
    opportunity = opportunityComponents(m, plan),
    cs = score(catalyst),
    os = score(opportunity),
    blockers = marketBlockers(m, p);
  const add = (when: boolean, code: string, kind: Blocker["kind"], text: string) => {
    if (when) blockers.push({ code, kind, text });
  };
  add(f.discredited || f.stage === "denied", "denied", "reject", "The claim has been denied");
  add(!!f.adverse, "adverse", "reject", `Adverse disclosure from the same company: ${f.adverse}`);
  add(f.stage === "disputed", "disputed", "reject", "Critical evidence conflicts");
  add(f.expired, "expired", "wait", "The claim expired without new evidence");
  add(f.stage !== "confirmed" || !f.hasPrimary, "unconfirmed", "wait", "No original primary record confirms this");
  add(f.direction !== "positive", "direction", "wait", "Not a verified positive change");
  add(m.observationOnly, "observation_only", "wait", "Biotech catalysts are observation-only");
  add(!plan, "plan", "wait", planReject ?? "No valid plan");
  add(!!plan && plan.ratio < p.minRewardRisk, "reward_risk", "wait", `Net reward/risk is below ${p.minRewardRisk}`);
  add(cs.score < p.minScore || os.score < p.minScore, "score", "wait", `A score is below ${p.minScore}`);
  add(cs.coverage < p.minCoverage || os.coverage < p.minCoverage, "coverage", "wait", `Evidence coverage is below ${p.minCoverage}%`);
  // The reason that settles the matter is shown first.
  const rank = { reject: 0, extended: 1, data: 2, wait: 2 };
  blockers.sort((a, b) => rank[a.kind] - rank[b.kind]);
  const has = (k: Blocker["kind"]) => blockers.some((b) => b.kind === k);
  const developing = ["unverified", "reported"].includes(f.stage) && !f.expired;
  const state: State = has("reject")
    ? "avoid"
    : has("extended")
      ? "extended"
      : developing
        ? "watching"
        : has("data")
          ? "data_unavailable"
          : has("wait")
            ? f.expired
              ? "no_setup"
              : "watching"
            : "paper_candidate";
  return {
    state,
    catalyst,
    opportunity,
    catalystScore: cs.score,
    catalystCoverage: cs.coverage,
    opportunityScore: os.score,
    opportunityCoverage: os.coverage,
    blockers,
  };
}
