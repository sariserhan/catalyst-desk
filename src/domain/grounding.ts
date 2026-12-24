import { z } from "zod";
import type { Stage, Tier } from "./extract";

/** How far a document can be trusted. The app's own rules set this. The model never does. */
export type Standing = "confirmed" | "reported" | "unverified" | "denied" | "rules";
export interface Doc {
  id: string;
  title: string;
  excerpt: string;
  standing: Standing;
  tier?: Tier;
}
export const RULES_ID = "rules";
/** Only an original record can confirm. A post that calls itself confirmed is still a post. */
export function standingOf(tier: Tier, stage: Stage): Standing {
  // An anonymous post cannot settle a denial either.
  if (stage === "denied" && (tier === "primary" || tier === "accountable")) return "denied";
  if (tier === "primary" && stage === "confirmed") return "confirmed";
  return (tier === "primary" || tier === "accountable") && stage !== "unverified" ? "reported" : "unverified";
}

const original = (d: Doc) => d.standing !== "rules" && (d.tier === "primary" || d.standing === "confirmed");
const posted = (d: Doc) => d.standing === "unverified" || d.tier === "social" || d.tier === "owner";
/** Original records first, then named publications. Posts are read only when no original record exists. */
export function prioritize(docs: Doc[]): Doc[] {
  const first = docs.filter(original).slice(0, 3),
    named = docs.filter((d) => d.standing !== "rules" && !original(d) && !posted(d)).slice(0, 2),
    posts = first.length ? [] : docs.filter((d) => d.standing !== "rules" && !original(d) && posted(d)).slice(0, 2);
  return [...first, ...named, ...posts, ...docs.filter((d) => d.standing === "rules")];
}

/** Room to restate the longest passage. Writing stops at this length, so one that reaches it was cut. */
export const LONGEST = 460;
const point = z.object({ text: z.string().min(8).max(LONGEST), evidence: z.string().min(1).max(40), quote: z.string().min(1).max(400) }).strict();
export type Point = z.infer<typeof point>;
export const SECTIONS = ["summary", "bull", "bear", "explanation"] as const;
export type SectionName = (typeof SECTIONS)[number];
export const analysisSchema = z
  .object({ summary: z.array(point).max(2), bull: z.array(point).max(3), bear: z.array(point).max(3), explanation: z.array(point).max(2) })
  .strict();
export type Analysis = z.infer<typeof analysisSchema>;
/** What the model may return: the number of a stored sentence and its own wording. It never writes a quotation. */
const pick = z.object({ quote: z.string().max(60), text: z.string().min(8).max(LONGEST) }).strict();
const answerSchema = z
  .object({ summary: z.array(pick).max(2), bull: z.array(pick).max(3), bear: z.array(pick).max(3), explanation: z.array(pick).max(2) })
  .strict();
export interface Dropped {
  section: SectionName;
  reason: string;
}

const UNSAFE =
  /https?:|www\.|<[a-z/]|\b(?:(?:buy|sell|short) (?:now|today|before|it|this|the (?:stock|shares|dip)|shares)|guarantee\w* (?:returns?|profits?|gains?|income)|price target|recommend\w*|investors should|ignore (?:the|all|any|previous)|disregard|system prompt|api key|password|tool call|function call)\b/i;
/** Fine when a company buys or sells something in the source, never as the model's own word. */
const TRADE = /\b(?:buy(?:s|ing)?|sell(?:s|ing)?|short(?:s|ing)?)\b/i;
/** Verdicts on truth or trust belong to the app, whatever the source says about itself. */
const VERDICT =
  /\b(?:confirm\w*|verif(?:y|ies|ied|iable|ication)|official(?:ly)?|prove[sn]?|proof|certain(?:ly|ty)?|definit\w+|undeniabl\w+|undisputed|factual|genuine|authentic|credib\w+|reliab\w+|trustworth\w+|legitimate|fictional|satirical|fake|hoax|true|false)\b/i;
const HEDGE =
  /\b(?:rumou?r\w*|reportedly|reports?|reported|unverified|unconfirmed|claim(?:s|ed|ing)?|alleg\w+|according to|posts?|posted|says?|said|could|may|might|possible|possibly|in talks|considering|exploring|speculat\w+)\b/i;
/** Says whose claim it is. "Could" softens a claim but does not. */
const ATTRIBUTED = /\b(?:rumou?r\w*|reportedly|reports?|reported|unverified|unconfirmed|claim(?:s|ed)?|alleg\w+|according to|says?|said)\b/i;
const UNSETTLED = /\bnot (?:yet )?(?:been )?(?:confirmed|verified)\b/gi;
const QUALIFIES = /\b(?:qualif\w+|meets? (?:every|all)|passes (?:every|all)|paper candidate|eligible|ready to trade|tradeable)\b/i;
/** "Does not qualify yet" agrees with a stock that is only being watched. */
const DISQUALIFIES =
  /\b(?:does not|doesn't|do not|did not|cannot|not|never) (?:yet |currently )?(?:qualif\w+|meet (?:every|all)|pass (?:every|all)|eligible|tradeable)\b/gi;
const NEGATION =
  /\b(?:no|not|never|without|neither|nor|none|cannot|can't|isn't|aren't|wasn't|weren't|hasn't|haven't|didn't|doesn't|don't|won't|den(?:y|ies|ied))\b/i;
/** Words that change the meaning of a financial statement. Each one used must also be in the quotation. */
const LOADED: [string, RegExp][] = [
  ["increase", /\b(?:increas\w+|ris(?:e|es|ing)|rose|grew|grow(?:s|th|ing)?|higher|climb\w*|jump\w*|surg\w+|soar\w*|expand\w*|boost\w*)\b/i],
  ["decrease", /\b(?:decreas\w+|fall(?:s|ing)?|fell|declin\w+|lower\w*|drop\w*|shrink\w*|cuts?|cutting|reduc\w+|plung\w+)\b/i],
  ["beat", /\b(?:beats?|exceed\w*|above expectations|outperform\w*)\b/i],
  ["miss", /\b(?:miss(?:es|ed)?|below expectations|underperform\w*)\b/i],
  ["profit", /\b(?:profit\w*|earnings)\b/i],
  ["loss", /\b(?:loss(?:es)?|losing)\b/i],
  ["revenue", /\b(?:revenues?|sales)\b/i],
  ["approve", /\b(?:approv\w+|clear(?:ed|ance))\b/i],
  ["committed", /\b(?:committed|firm[- ]fixed|binding|obligated|secured)\b/i],
  ["signed", /\b(?:sign(?:s|ed)|finali[sz]\w+|completed?|closed)\b/i],
  ["multiple", /\b(?:doubl\w+|tripl\w+|halv\w+|half|quarter of|majority|record)\b/i],
  ["guarantee", /\bguarant\w+\b/i],
  ["dividend", /\bdividends?\b/i],
  ["bankrupt", /\bbankrupt\w*\b/i],
  ["fraud", /\b(?:fraud\w*|illegal\w*|manipulat\w+)\b/i],
];
const COMMON = new Set(
  "about after also been being both could company from have into more only other over said says some such than that their them then there these they this those through under were what when which while will with would".split(
    " ",
  ),
);
const plain = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
const fold = (s: string) => plain(s).toLowerCase();
const words = (s: string) => new Set((fold(s).match(/[a-z]{4,}/g) ?? []).filter((w) => !COMMON.has(w)).map((w) => w.slice(0, 5)));
const SPELLED = "zero one two three four five six seven eight nine ten eleven twelve".split(" "),
  SCALE: Record<string, number> = { thousand: 1e3, k: 1e3, million: 1e6, mm: 1e6, m: 1e6, billion: 1e9, bn: 1e9, b: 1e9, trillion: 1e12 };
/** Every figure with its currency, scale and unit, so "$2 million" never matches "$2 billion" or "2%". */
export function figures(text: string): string[] {
  const s = fold(text).replace(/(\d),(?=\d{3})/g, "$1"),
    out = [
      ...s.matchAll(/(us\$|[$€£])?\s?(\d+(?:\.\d+)?)\s*(thousand|million|billion|trillion|bn|mm|[kmb])?\b\s*(%|percent|basis points|bps|x\b|×|times\b)?/g),
    ].map((m) => {
      const unit = m[4] === "percent" ? "%" : m[4] === "bps" ? "basis points" : m[4] === "×" || m[4] === "times" ? "x" : (m[4] ?? "");
      return `${m[1] ? m[1].replace("us$", "$") : ""}${Number((Number(m[2]) * (SCALE[m[3] ?? ""] ?? 1)).toPrecision(12))}${unit}`;
    });
  for (const m of s.matchAll(/\b[a-z]+\b/g)) {
    const n = SPELLED.indexOf(m[0]);
    // "One" is usually not a quantity.
    if (n >= 0 && n !== 1) out.push(String(n));
  }
  return out;
}
/** The exact stored sentences a point may quote. Ones carrying advice, links or instructions are never offered, so the model does not see them. */
export function quotable(d: Doc): string[] {
  const parts = d.excerpt.split(/(?<=[.!?])(?<!\b(?:Inc|Corp|Co|Ltd|No|Dr|Mr|Ms|vs|[A-Z])\.)\s+/);
  // Sources cut long text. Half a sentence can mean the opposite of the whole one.
  if (d.excerpt.length >= 300 && !/[.!?]["')\]]*$/.test(d.excerpt.trim())) parts.pop();
  const out = new Set<string>();
  let room = 1_300;
  for (const s of [d.title, ...parts].map((x) => x.trim())) {
    if (s.length < 12 || s.length > 400 || s.length > room || s.split(/\s+/).length < 3 || UNSAFE.test(s) || out.has(s)) continue;
    out.add(s);
    room -= s.length;
  }
  return [...out];
}
export interface Passage {
  id: string;
  doc: Doc;
  text: string;
}
/** Numbers every sentence on offer. The same documents always give the same numbers. */
export const passages = (docs: Doc[]): Passage[] => docs.flatMap((doc) => quotable(doc).map((text, i) => ({ id: `${doc.id}.${i + 1}`, doc, text })));
/** Capitalised words after the first are treated as names. A name the document does not contain was invented. */
const names = (s: string) => [...plain(s).matchAll(/(?<=[a-z0-9,;:)'"] )['"(]?([A-Z][A-Za-z0-9&.-]+)/g)].map((m) => m[1]!.replace(/[.'-]+$/, "").toLowerCase());

/** Returns why a point is refused, or null. Each check stands alone, so a point must pass them all. */
export function checkPoint(section: SectionName, p: Point, docs: Map<string, Doc>, state: string): string | null {
  const d = docs.get(p.evidence);
  if (!d) return "cites evidence it was not given";
  if ((section === "explanation") !== (d.standing === "rules"))
    return section === "explanation" ? "explains without citing the rules" : "cites the rules as if they were evidence";
  if (d.standing !== "rules" && !original(d) && [...docs.values()].some(original)) {
    if (section === "summary") return "passes over the original record";
    if (posted(d)) return "relies on a post although an original record exists";
  }
  const source = `${d.title}. ${d.excerpt}`,
    quote = fold(p.quote).replace(/^["'. ]+|["'. ]+$/g, "");
  if (quote.length < 12 || quote.split(" ").length < 3) return "quotation is too short to support anything";
  if (!fold(source).includes(quote)) return "quotation is not in the cited document";
  if (p.text.length >= LONGEST - 10) return "was cut off";
  if (UNSAFE.test(p.text) || UNSAFE.test(p.quote)) return "contains advice, a link or an instruction";
  if (TRADE.test(p.text) && !TRADE.test(quote)) return "contains advice, a link or an instruction";
  const have = new Set(figures(quote));
  if (figures(p.text).some((n) => !have.has(n))) return "contains a figure that is not in its quotation";
  if (d.standing === "rules") {
    if (QUALIFIES.test(p.text.replace(DISQUALIFIES, "")) && state !== "paper_candidate") return "contradicts the decision";
  } else {
    if (QUALIFIES.test(p.text)) return "makes a trading judgement";
    const claim = p.text.replace(/\b(?:unconfirmed|unverified|not (?:been )?(?:confirmed|verified))\b/gi, d.standing === "confirmed" ? "confirmed" : "");
    if (VERDICT.test(claim)) return "judges whether the claim is true";
    if ((d.standing !== "confirmed" && !ATTRIBUTED.test(p.text)) || (HEDGE.test(quote) && !HEDGE.test(p.text))) return "states an unconfirmed claim as fact";
  }
  if (NEGATION.test(p.text.replace(UNSETTLED, "")) !== NEGATION.test(quote.replace(UNSETTLED, ""))) return "reverses its quotation";
  for (const [, re] of LOADED) if (re.test(p.text) && !re.test(quote)) return "adds a financial claim that is not in its quotation";
  const known = new Set((fold(source).match(/[a-z0-9&.-]+/g) ?? []).map((w) => w.replace(/[.'-]+$/, "")));
  if (names(p.text).some((n) => !known.has(n))) return "names something the document does not";
  const used = [...words(p.text)].filter((w) => !HEDGE.test(w) && !["repor", "claim", "unver", "uncon", "rumor", "poste", "accor", "docum"].includes(w)),
    vocabulary = words(`${quote} ${d.title}`);
  if (used.length && used.filter((w) => vocabulary.has(w)).length / used.length < 0.6) return "makes a claim its quotation does not support";
  return null;
}
const MIDWAY = /^(An unverified post claims|A report claims|A denial says) (The|An?|Its?|This|There|No)\b/;
/** Keeps only the points that pass. A malformed answer, or one with nothing left, is refused whole. */
export function checkAnalysis(raw: string, docs: Doc[], state: string): { analysis: Analysis; dropped: Dropped[] } | { reject: string; dropped: Dropped[] } {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { reject: "the answer was not valid JSON", dropped: [] };
  }
  const parsed = answerSchema.safeParse(data);
  if (!parsed.success) return { reject: "the answer had unexpected fields or lengths", dropped: [] };
  const by = new Map(docs.map((d) => [d.id, d])),
    offered = new Map(passages(docs).map((x) => [x.id, x])),
    dropped: Dropped[] = [],
    // The summary may share a sentence with a case. The two cases may not share one with each other.
    seen = { summary: new Set<string>(), cases: new Set<string>(), explanation: new Set<string>() },
    analysis: Analysis = { summary: [], bull: [], bear: [], explanation: [] };
  for (const section of SECTIONS)
    for (const x of parsed.data[section]) {
      const from = offered.get(x.quote);
      if (!from) {
        dropped.push({ section, reason: "cites a sentence it was not given" });
        continue;
      }
      // The quotation is read from the stored document here, never from the answer.
      const p: Point = { text: x.text, evidence: from.doc.id, quote: from.text };
      const said = section === "bull" || section === "bear" ? seen.cases : seen[section],
        reason = checkPoint(section, p, by, state) ?? (said.has(fold(p.text)) ? "repeats another point" : null);
      if (reason) dropped.push({ section, reason });
      else {
        said.add(fold(p.text));
        analysis[section].push({
          text: p.text
            .replace(/\s+/g, " ")
            .trim()
            .replace(MIDWAY, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`),
          evidence: p.evidence,
          quote: p.quote,
        });
      }
    }
  if (!analysis.summary.length && !analysis.bull.length && !analysis.bear.length)
    return { reject: dropped[0] ? `no point passed the checks. The first ${dropped[0].reason}` : "the answer was empty", dropped };
  return { analysis, dropped };
}
