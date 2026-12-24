import { median } from "./measures";

export const DISCUSSION = { minOrigins: 5, multiple: 3, floor: 2, minHistory: 5 };
/** Compares distinct origins with equal earlier windows. Too little history is unknown, never "normal". */
export function discussionSpike(current: number, prior: number[]): { spike: boolean | null; usual: number | null } {
  if (prior.length < DISCUSSION.minHistory) return { spike: null, usual: null };
  const usual = Math.max(DISCUSSION.floor, median(prior) ?? 0);
  return { spike: current >= DISCUSSION.minOrigins && current >= DISCUSSION.multiple * usual, usual };
}
export interface SourceRecord {
  confirmed: number;
  denied: number;
  unresolved: number;
}
/** A source is only described once enough of its claims have a known ending. */
export function trackRecord(r: SourceRecord, minimum = 10): { resolved: number; rate: number | null; label: string } {
  const resolved = r.confirmed + r.denied;
  if (resolved < minimum) return { resolved, rate: null, label: `Too few to judge: ${resolved} of ${minimum} resolved` };
  const rate = r.confirmed / resolved;
  return { resolved, rate, label: `${Math.round(rate * 100)}% later confirmed` };
}
