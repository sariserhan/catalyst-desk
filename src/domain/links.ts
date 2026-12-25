import { everyday, norm } from "./identity";

export type LinkKind = "customer" | "supplier" | "competitor";
export interface Mention {
  /** What the named company is to the company that filed the report. */
  kind: LinkKind;
  /** The company as the report writes it. */
  name: string;
  sentence: string;
}
const CUES: [LinkKind, RegExp][] = [
  [
    "customer",
    /\b(?:(?:largest|major|significant|principal|key|primary) customers?|customers? (?:include[sd]?|including|such as|are|were|was)|customers?,? (?:[\w.&,'’ -]{0,80})?(?:accounted for|represented|comprised))\b/i,
  ],
  [
    "supplier",
    /\b(?:(?:sole|single|principal|primary|key|major|largest|significant|third[- ]party|limited number of) (?:source )?(?:suppliers?|vendors?|foundr(?:y|ies)|contract manufacturers?)|suppliers? (?:include[sd]?|including|such as|are))\b/i,
  ],
  [
    "competitor",
    /\b(?:competitors? (?:include[sd]?|including|such as|are)|(?:principal|primary|main|major|significant|direct|key|largest) competitors?|competes? (?:[\w-]+ ){0,4}(?:with|against)|competition from)\b/i,
  ],
];
/** Money coming in makes a customer only of the company right after these words, not of any company in the sentence. */
const PAID_BY = /\b(?:sales to|revenues? from)\b/i,
  NOT_PAID = /\b(?:excluding|excludes?|interchange)\b[^,;]{0,25}$/i,
  LEADS_TO =
    /^(?:and|or|of|the|our|its|their|to|by|both|each|one|two|three|four|five|large|larger|largest|top|major|significant|principal|key|primary|single|customers?|wholesalers?|distributors?|retailers?|resellers?|tenants?|affiliates|subsidiaries|including|include|included|such|as|namely|were|was|are)$/;
function paidBy(sentence: string, cue: number, name: string): boolean {
  const from = cue + PAID_BY.exec(sentence.slice(cue))![0].length,
    at = sentence.indexOf(name, from);
  if (at < 0 || NOT_PAID.test(sentence.slice(0, cue))) return false;
  // "Sales of magnets to General Motors": what was sold may stand in between, the buyer still follows "to".
  const between = sentence.slice(from, at).replace(/^ (?:the )?sales? of [^,;.]{1,80} to(?= )/, "");
  return between.split(/[^\w&'’-]+/).every((w) => !/^[a-z]/.test(w) || LEADS_TO.test(w));
}
/** Court cases, past jobs, lenders and share listings name companies without describing business between them. */
const OTHER =
  /\bvs?\. (?=[A-Z])|\b(?:plaintiffs?|defendants?|lawsuit|litigation|court|prior to joining|previously served|served as|board of directors|director of|underwriters?|credit agreement|lenders?|trustee|transfer agent|auditors?|registered public accounting|benchmark index|peer group|total (?:shareholder|stockholder) return|formerly|no longer|former (?:customer|supplier)|majority-owned|wholly[- ]owned|(?:separation|spin-?off) from|franchise agreements?)\b/i;
const FORM = "(?:Incorporated|Inc|Corporation|Corp|Company|Co|Limited|Ltd|plc|PLC|LLC|L\\.P|N\\.V|S\\.A|AG|SE)";

/** Exchanges and regulators appear in every report. */
const EVERYWHERE = new Set(["nasdaq", "intercontinental exchange", "new york stock exchange"]);

/** Report text without markup. Table cells and blocks end a sentence, so a name never joins the wrong one. */
export function reportText(html: string): string {
  return html
    .replace(/<(script|style|ix:header)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(?:p|div|td|tr|li|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(?:nbsp|#160|#xa0);/gi, " ")
    .replace(/&(?:amp|#38);/gi, "&")
    .replace(/&(?:rsquo|#8217|#x2019|apos|#39);/gi, "'")
    .replace(/&(?:ldquo|rdquo|quot|#822[01]|#x201[cd]);/gi, '"')
    .replace(/&(?:[mn]dash|#821[12]|#x201[34]);/gi, "-")
    .replace(/&#?\w+;/g, " ")
    .replace(/[ \t\u00a0]+/g, " ");
}
/** Names of listed companies, by normalized name. A name two companies share is left out. */
export type Names = Map<string, string>;
export function nameIndex(aliases: { issuerId: string; kind: string; norm: string }[]): Names {
  const m = new Map<string, string>(),
    shared = new Set<string>();
  for (const a of aliases) {
    if (a.kind === "symbol" || a.norm.length < 3) continue;
    if (m.has(a.norm) && m.get(a.norm) !== a.issuerId) shared.add(a.norm);
    m.set(a.norm, a.issuerId);
  }
  for (const n of shared) m.delete(n);
  return m;
}
/** Listed companies a report names as its customers, suppliers or competitors, each with the sentence that says so. */
export function businessLinks(text: string, names: Names, self: string): (Mention & { issuerId: string })[] {
  const found = new Map<string, Mention & { issuerId: string }>();
  for (const line of text.split("\n")) {
    if (line.length < 40) continue;
    for (const raw of line.split(/(?<=[a-z0-9)%"][.;!?])\s+(?=[A-Z"])(?<!\b(?:Inc|Corp|Co|Ltd|No|St|U\.S|vs?)\.\s)/)) {
      const sentence = raw.trim();
      if (sentence.length < 40 || sentence.length > 900 || OTHER.test(sentence)) continue;
      const cues = CUES.flatMap(([kind, re]) => {
        const m = re.exec(sentence);
        return m ? [{ kind, at: m.index }] : [];
      });
      const paid = cues.some((c) => c.kind === "customer") ? null : PAID_BY.exec(sentence);
      if (paid) cues.push({ kind: "customer", at: paid.index });
      if (cues.length !== 1) continue;
      const { kind } = cues[0]!;
      for (const m of sentence.matchAll(/\b[A-Z][\w&'’-]*(?:\.com)?(?:(?: (?:of|and|&|the))? [A-Z][\w&'’-]*){0,5}/g)) {
        const words = m[0].replace(/['’]s\b/g, "").split(" ");
        for (let i = 0; i < words.length;) {
          let step = 1;
          for (let n = words.length - i; n > 0; n--) {
            const name = words.slice(i, i + n).join(" "),
              key = norm(name),
              id = names.get(key);
            if (!id) continue;
            step = n;
            // An everyday word, or a few capitals that may stand for anything, needs its legal form beside it.
            const unsure = everyday(key) || /^[A-Z&]{2,4}$/.test(name),
              after = sentence.slice(sentence.indexOf(name) + name.length),
              formal = new RegExp(`^,? ${FORM}\\b`).test(after),
              // "NVIDIA relies on suppliers such as" is about NVIDIA's business, not the filer's.
              about = /^(?:,? (?:Inc|Corp)\.?)? (?:relies|depends|purchases|sources) /.test(after) || (!!paid && !paidBy(sentence, paid.index, name));
            if (!about && id !== self && !EVERYWHERE.has(key) && (!unsure || formal) && !found.has(`${id}:${kind}`))
              found.set(`${id}:${kind}`, { issuerId: id, kind, name, sentence });
            break;
          }
          i += step;
        }
      }
    }
  }
  return [...found.values()];
}
