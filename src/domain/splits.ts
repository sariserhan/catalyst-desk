import { etDate } from "./time";

export interface Split {
  instrumentId: string;
  exDate: string;
  ratio: number;
}
/** New shares per old share, for prices stored before the split took effect. Later deliveries are already adjusted. */
export function splitFactor(splits: Split[], instrumentId: string, sessionDate: string, storedAt: Date, today: string): number {
  let k = 1;
  for (const s of splits) if (s.instrumentId === instrumentId && s.exDate <= today && sessionDate < s.exDate && etDate(storedAt) < s.exDate) k *= s.ratio;
  return k;
}
