import { addDays } from "./time";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const KINDS: [string, RegExp, boolean][] = [
  ["earnings", /\b(quarter\w*|fiscal|financial|full[- ]year|earnings)\b[^.]{0,60}\b(results|earnings|call)\b|\bearnings (?:release|call|conference)\b/i, true],
  ["regulatory", /\b(PDUFA|target action date|advisory committee|FDA decision)\b/i, true],
  ["meeting", /\b(investor day|annual meeting|shareholder meeting|analyst day)\b/i, false],
];
const FUTURE = /\b(will|to (?:report|announce|release|host|hold|present|discuss)|scheduled|expects?|plans?|set for|target)\b/i;
export interface Scheduled {
  kind: string;
  date: string;
  binary: boolean;
}

/** Finds one explicit future date in an issuer's own notice. A sentence without a full date gives nothing. */
export function scheduledDate(text: string, today: string): Scheduled | null {
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
    const kind = KINDS.find(([, re]) => re.test(sentence));
    const m = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?,\s*(\d{4})\b/i.exec(
      sentence,
    );
    if (!kind || !m || !FUTURE.test(sentence)) continue;
    const month = MONTHS.indexOf(m[1]!.toLowerCase()) + 1;
    const date = `${m[3]}-${String(month).padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
    const real = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(+real) || real.getUTCDate() !== Number(m[2])) continue;
    if (date > today && date <= addDays(today, 180)) return { kind: kind[0], date, binary: kind[2] };
  }
  return null;
}
