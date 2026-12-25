import { z } from "zod";
import { SECTOR_ETF } from "@/engine/apply";
import { THEMES } from "./themes";
const list = <T extends string>(xs: readonly [T, ...T[]]) => z.array(z.enum(xs)).max(10).optional();
export const STAGES = ["unverified", "reported", "confirmed", "denied", "disputed", "expired"] as const;
export const FAMILY = [
  "contract",
  "merger",
  "guidance",
  "earnings",
  "regulatory",
  "insider",
  "buyback",
  "financing",
  "management",
  "product",
  "related",
  "other",
] as const;
export const STATES = ["paper_candidate", "watching", "extended", "avoid", "data_unavailable", "no_setup"] as const;
export const TIERS = ["primary", "accountable", "social", "owner"] as const;
/** Broad sectors first, then the narrower industries. */
export const SECTORS = [...Object.keys(SECTOR_ETF), ...Object.keys(THEMES)] as [string, ...string[]];
/** Everyday names for some of them. */
const SECTOR_WORDS: Record<string, RegExp> = {
  Semiconductors: /\b(?:semiconductors?|chips?|chipmakers?)\b/,
  Biotech: /\bbiotech(?:s|nology)?\b/,
  "AI infrastructure": /\bAI (?:infrastructure|data cent(?:er|re)s?)\b/,
  "Electric vehicles": /\b(?:electric vehicles?|EVs?)\b/,
  Cybersecurity: /\bcyber ?-?security\b/,
  Fintech: /\bfintechs?\b/,
};
export const filterSchema = z.object({
  text: z.string().max(200).optional(),
  stage: list(STAGES),
  family: list(FAMILY),
  state: list(STATES),
  tier: list(TIERS),
  sector: z.array(z.enum(SECTORS)).max(SECTORS.length).optional(),
  relation: list(["direct", "anticipation", "second_order"]),
  since: z.iso.date().optional(),
  until: z.iso.date().optional(),
  maxMove: z.number().min(0).max(1).optional(),
  minRoom: z.number().min(0).max(1).optional(),
});
export type Filter = z.infer<typeof filterSchema>;
export const PRESETS = [
  "Defense contract leads with less than 2% price movement",
  "New supplier signals with no confirmed order",
  "Stories denied since yesterday",
];
const STAGE_WORDS: [RegExp, Filter["stage"]][] = [
  [/\b(no|without a|un)\s?-?confirmed( order| report)?s?\b/, ["unverified", "reported"]],
  [/\bunconfirmed\b|\brumou?rs?\b|\bleads?\b/, ["unverified", "reported"]],
  [/\bdenied\b/, ["denied"]],
  [/\bdisputed\b/, ["disputed"]],
  [/\bconfirmed\b/, ["confirmed"]],
  [/\bexpired\b/, ["expired"]],
];
const FAMILY_WORDS: [RegExp, (typeof FAMILY)[number]][] = [
  [/\bcontracts?\b|\bprocurement\b/, "contract"],
  [/\bmergers?\b|\btakeovers?\b|\bacquisitions?\b/, "merger"],
  [/\bguidance\b/, "guidance"],
  [/\bearnings\b/, "earnings"],
  [/\binsiders?\b/, "insider"],
  [/\bbuybacks?\b/, "buyback"],
  [/\bofferings?\b|\bdilution\b/, "financing"],
  [/\bregulatory\b|\bfda\b/, "regulatory"],
];
/** Turns a supported phrase into visible filters. Anything it does not understand stays as literal text and is reported. */
export function parseQuery(raw: string, today: string): { filter: Filter; unrecognized: string[] } {
  const filter: Filter = {},
    unrecognized: string[] = [];
  let rest = ` ${raw.trim()} `;
  const quoted = [...rest.matchAll(/"([^"]+)"/g)].map((m) => m[0]);
  for (const q of quoted) rest = rest.replace(q, " ");
  const take = (re: RegExp) => {
    const m = new RegExp(re.source, "i").exec(rest);
    if (m) rest = rest.replace(m[0], " ");
    return m;
  };
  const structured = /\b(with|since|leads?|signals?|stories|less than|under|no confirmed|denied|setups?|candidates?)\b/i.test(rest);
  if (!structured) return { filter: raw.trim() ? { text: raw.trim().slice(0, 200) } : {}, unrecognized };
  const mv = take(/\b(?:with )?(?:less than|under|below) (\d+(?:\.\d+)?)\s?% (?:price )?(?:move(?:ment)?|change)\b/);
  if (mv) filter.maxMove = Math.min(1, Number(mv[1]) / 100);
  const day = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };
  if (take(/\bsince yesterday\b/)) filter.since = day(1);
  else if (take(/\btoday\b/)) filter.since = today;
  else {
    const w = take(/\b(?:in the )?(?:last|past) (\d{1,2}) days\b/);
    if (w) filter.since = day(+w[1]!);
  }
  const supplier = take(/\b(suppliers?|customers?)( signals?)?\b/);
  if (supplier) filter.relation = ["second_order", "anticipation"];
  for (const [re, stage] of STAGE_WORDS)
    if (take(re)) {
      filter.stage ??= stage;
    }
  for (const [re, f] of FAMILY_WORDS) if (take(re)) filter.family = [...(filter.family ?? []), f];
  for (const s of SECTORS) if (take(SECTOR_WORDS[s] ?? new RegExp(`\\b${s}\\b`))) filter.sector = [...(filter.sector ?? []), s];
  if (take(/\b(qualifying )?(candidates?|setups?)\b/)) filter.state = ["paper_candidate"];
  const odd = take(/\b(with|where)\s+[^,]*?\d+[^,]*/);
  if (odd) unrecognized.push(odd[0].trim());
  const left = rest
      .replace(/\b(with|no|new|and|the|a|an|of|for|in|that|are|stories|signals?|events?|orders?)\b/gi, " ")
      .replace(/[,.?]/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
    text = [...quoted, left].filter(Boolean).join(" ");
  if (text) filter.text = text.slice(0, 200);
  return { filter, unrecognized };
}
export function decodeFilter(v: string | undefined): Filter {
  if (!v) return {};
  try {
    const r = filterSchema.safeParse(JSON.parse(Buffer.from(v, "base64url").toString("utf8")));
    return r.success ? r.data : {};
  } catch {
    return {};
  }
}
export const encodeFilter = (f: Filter) => Buffer.from(JSON.stringify(f)).toString("base64url");
