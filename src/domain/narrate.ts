export interface CardFacts {
  symbol: string;
  state: string;
  stage: string;
  blockers: { code: string; kind: string; text: string }[];
  components: { label: string; credit: number | null; rule: string; key: string }[];
  plan: { stop: number; target: number } | null;
}
const HEAD: Record<string, (s: string) => string> = {
  paper_candidate: (s) => `${s} meets every rule for a paper trade.`,
  watching: (s) => `Watch ${s}. It does not qualify yet.`,
  extended: (s) => `${s} has already moved too far for a new entry.`,
  avoid: (s) => `Avoid ${s} for now.`,
  data_unavailable: (s) => `${s} cannot be judged: required data is missing.`,
  no_setup: (s) => `No setup in ${s}.`,
};
/** Why a part-credit result is a weakness, in plain words. */
const LIMIT: Record<string, string> = {
  significance: "The size of the effect is limited or not fully stated",
  credibility: "Reported, but not by the original source",
  surprise: "No dated expectation shows how much of this was already known",
  support: "Only one independent source supports it",
  relevance: "The timing is plausible but not imminent",
  freshness: "The news is no longer fresh",
  room: "The target is closer than two units of risk, or is only a scenario",
  downside: "There is a known elevated risk",
  extension: "Part of the move has already happened",
  volume: "Trading volume is only ordinary",
  structure: "The price is above only one of its two reference levels",
  market: "Only one of the market and the sector is up",
};
/** Rules-based wording. Every sentence restates a stored rule result. */
export function narrate(c: CardFacts) {
  const say = (x: CardFacts["components"][number]) => `${x.label}: ${x.rule}`,
    bull = c.components.filter((x) => x.credit === 1).map(say),
    bear = [...c.blockers.map((b) => b.text), ...c.components.filter((x) => x.credit === 0).map(say)],
    limits = c.components.filter((x) => x.credit === 0.5).map((x) => LIMIT[x.key] ?? say(x)),
    open = c.components.filter((x) => x.credit === null).map(say),
    money = (n: number) => `$${n.toFixed(2)}`;
  return {
    headline: (HEAD[c.state] ?? ((s: string) => s))(c.symbol) + (c.state !== "paper_candidate" && c.blockers[0] ? ` ${c.blockers[0].text}.` : ""),
    bull: bull.slice(0, 4),
    bear: [...new Set(bear)].slice(0, 4),
    /** Part credit only. These weaken the case without contradicting it. */
    limits: limits.slice(0, 3),
    unknown: open.slice(0, 4),
    counter: bear[0] ?? limits[0] ?? open[0] ?? "No specific contrary evidence has been found, which is not proof there is none",
    invalidation:
      c.stage === "confirmed"
        ? c.plan
          ? `A bid at or below ${money(c.plan.stop)}, or a denial of the claim`
          : "A denial or correction of the claim"
        : "A denial, or three sessions with no new evidence",
    source: "rules" as const,
  };
}
