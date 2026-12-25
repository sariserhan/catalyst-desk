import { createHash } from "node:crypto";
import { tell, TELLING } from "./telling";
export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const SUFFIX = /\b(incorporated|inc|corporation|corp|company|co|limited|ltd|plc|holdings?|group|class [a-c]|common stock)\b/g;
export const companyKey = (s: string) => {
  const key = norm(norm(s).replace(SUFFIX, " "));
  // "Southern Company (The)" is filed name first.
  return key.replace(/ the$/, "") || key;
};
/** A foreign company's legal form, as in "ASML Holding N.V.". Headlines leave it out. */
const FORM = /( (s a b de c v|s a c i f y a|s a a|s p a|s a|n v|b v|a s|a g|p l c|sociedad anonima|sa|nv|se|ag|ab|asa|oyj|tbk|publ))+$/;
/** Companies that headlines call something other than their registered name. */
export const KNOWN_AS: Record<string, string[]> = {
  TSM: ["TSMC", "Taiwan Semiconductor"],
  PHG: ["Philips"],
  BTI: ["British American Tobacco"],
  NGG: ["National Grid"],
  PBR: ["Petrobras"],
  MT: ["ArcelorMittal"],
  BUD: ["AB InBev"],
  PSNY: ["Polestar"],
  SPOT: ["Spotify"],
  LOGI: ["Logitech"],
  BBVA: ["BBVA"],
  LYB: ["LyondellBasell"],
  MICC: ["Magnum Ice Cream"],
  FMX: ["FEMSA"],
  ZGN: ["Zegna"],
  BP: ["BP plc"],
  // Written "AT&T" in headlines, which is read as one word below.
  T: ["ATT"],
};
/** Words found in headlines about anything at all. Without the company's ticker they are not even worth asking you about. */
const EMPTY = new Set(["here", "sea", "nice", "sound", "hello", "gravity", "ing"]);
/** Stored names that `telling.ts` judges instead. */
const SHORT = new Set(["visa", "on ag", "orion"]);
/** Short names that can only mean the company. */
const COINED = new Set(
  "tsmc asml bbva spotify shopify novartis embraer globant aercap criteo gerdau qiagen nebius alibaba ericsson nokia infosys sanofi unilever vodafone equinor netease baidu altria pdd att".split(
    " ",
  ),
);
export const nameKey = (s: string) => {
  const key = companyKey(s),
    short = key.replace(FORM, "");
  // "On AG" and "BP p.l.c." would be left with a word that says nothing.
  return short.length < 3 ? key : short;
};
/** Company names that are also everyday words. On their own they say nothing about who is meant. */
const ORDINARY = new Set(
  "accelerant acuity adobe aether affirm alamo alight align allot alphabet alps amplitude apple avalon aware ball bandwidth banner bark beeline bill blackberry block bonk booking box braze bullish bumble cactus cadre calumet capstone carnival caterpillar cheer chevron chewy citizens city click coffee coherent compass corning costar crane crawford crocs crown dana dave decent deluxe diagnostics diodes dole donaldson dover dow dreamland eastern employers enact energizer enhanced equitable escalade eve everest exponent fermi figs flex fluent fluor fold forward fossil founder fox freedom frontdoor frontier frontline gaia gap gauzy genius goldmining grab graham grail grande grandstand griffon happen harmonic harrow hawkins hayward highway hippo hub huntsman hyperfine ibex ichor icon immersion innovate intelligent inter interface intrusion kestrel kirby largo lase lazard lear lemonade lindsay lineage lionheart lucid mara marsh match maximus meridian merlin mosaic nerdy neutron news nextdoor noodles nova opera oracle ouster outdoor owlet parsons pattern pearson penumbra people perimeter playboy plexus polaris pool popular porch post powerbank prog progressive quantum radian rectitude reformation reliance revolve rogers root rum scholastic seaboard seer silvia sinclair snail snap snowflake solana southern southland spire star stereotaxis stewards strategy stratum stride strive tapestry target team tidewater toast toro torrid tron troops universal upstart vantage vertex viking vince waters whirlpool wise woodward workday workhorse xylem yeti"
    .split(" ")
    .concat([
      "healthcare services",
      "waste management",
      ..."lion wave tim elastic pics copa brookfield".split(" "),
      "gold fields",
      "edible garden",
      "x financial",
      "up fintech",
      "h world",
      "travel leisure",
      // AT&T, which must not be found in "look at T. Rowe Price".
      "at t",
      "pop culture",
      "my size",
      "quantum computing",
      "data storage",
      "life time",
      "public policy",
      "public storage",
      "information services",
      "health in tech",
      "high tide",
      "social commerce partners",
      "smart sand",
      "star equity",
      "the joint",
      "the honest",
      "good times restaurants",
      "game your game",
      "first bank",
      "national bank",
      "first community",
      "main street capital",
      "digital currency x technology",
      "core ai",
      "the one hospitality",
      "natural gas services",
      "international paper",
      "best buy",
    ]),
);
export const everyday = (name: string) => ORDINARY.has(name);
/** Links are addresses, not mentions: a shopping link does not make a post about the shop. */
export const withoutLinks = (s: string) =>
  s
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\bwww\.\S+/gi, " ")
    .replace(/(?<![\w@])[\w-]+(?:\.[\w-]+)+\/\S*/g, " ");
/** A former name says what a company used to be called. The company that has a similar name today is someone else. */
const FORMER = /\b(?:[Ff]ormerly|[Pp]reviously)(?: known as| called| named| with| at| of)?(?: [A-Z][\w&.'’-]*){1,5}/g;
/** "Former Acme executive joins Beta" is about Beta. */
const ALUMNI =
  /\b(?:[Ff]ormer|[Ee]x)[ -](?:[A-Z][\w&.'’-]*\s+){1,4}?(?=(?:[Ee]xecutive|[Cc]hief|C[EFOT]O|[Pp]resident|VP|[Dd]irector|[Oo]fficial|[Ee]mployee|[Ee]ngineer|[Vv]eteran|[Hh]ead|[Ll]eader|[Mm]anager|[Ss]cientist|[Rr]esearcher)\b)/g;
/** The outlet that published a story is not its subject. Its own news names it in another way, such as "New York Times Co. reports results". */
const OUTLETS = "(?:The )?(?:New York Times|Thomson Reuters|Nasdaq|Yahoo|USA Today|Gannett|Morningstar)",
  CREDIT = new RegExp(
    `(?:\\s[-–—|]\\s*|\\b(?:via|[Aa]ccording to|[Rr]eported by|[Ss]ource:)\\s+)${OUTLETS}(?=\\s*(?:$|[.,;)]?\\s+(?:https?:|www\\.|[\\w-]+\\.com)|[.,;)]))`,
    "g",
  );
/** The rules read English. Text mostly in another script would only be matched by the stray names in it. */
export function readable(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  return letters.filter((c) => !/\p{Script=Latin}/u.test(c)).length <= letters.length * 0.2;
}
export function canonicalUrl(raw: string): string {
  const u = new URL(raw);
  u.hash = "";
  u.protocol = "https:";
  u.hostname = u.hostname.replace(/^(www|m|amp)\./, "");
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$|ref_|cmp$|ncid)/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return u.href.replace(/\/$/, "");
}
const shingles = (s: string) => {
  const w = norm(s).split(" ");
  return new Set(w.length < 3 ? [w.join(" ")] : w.slice(2).map((_, i) => w.slice(i, i + 3).join(" ")));
};
export function similarity(a: string, b: string): number {
  const x = shingles(a),
    y = shingles(b);
  let n = 0;
  for (const s of x) if (y.has(s)) n++;
  return n / (x.size + y.size - n || 1);
}
export interface AliasRow {
  issuerId: string;
  kind: string;
  norm: string;
}
export interface Match {
  issuerId: string;
  method: string;
  status: "linked" | "quarantined";
}
/** The headline names the subject. A company named only in the text counts when it is tagged, or when the headline is itself an award, deal or similar. */
export function subjectsOf(title: string, body: string, aliases: AliasRow[], eventHeadline: boolean, about: string[] = []): Match[] {
  const all = matchIssuers(`${title}. ${body}`, aliases, about),
    named = new Set(matchIssuers(title, aliases, about).map((m) => m.issuerId));
  // A company the headline mentions only as somebody's past, or as the outlet, is not made the subject by the text below it.
  const passing = new Set(matchIssuers(title, aliases, about, true).flatMap((m) => (named.has(m.issuerId) ? [] : [m.issuerId])));
  return all
    .filter((m) => !passing.has(m.issuerId))
    .filter((m) => named.has(m.issuerId) || ["cashtag", "exchange symbol"].includes(m.method) || (!named.size && eventHeadline));
}
const set = (it: Iterable<RegExpMatchArray>) => new Set([...it].map((m) => norm(m[1]!)));
/**
 * Bare ticker words never match. A long or multi-word name stands on its own. A short name, or one that is an everyday word,
 * needs its own ticker beside it, a company suffix, or a provider that filed the story under that ticker (`about`). Otherwise it waits for review.
 */
export function matchIssuers(raw: string, aliases: AliasRow[], about: string[] = [], asWritten = false): Match[] {
  const text = asWritten ? withoutLinks(raw) : withoutLinks(raw.replace(CREDIT, " ")).replace(FORMER, " ").replace(ALUMNI, " "),
    // "$t" and "$t\bar" are formulas and "S#$T" is a swear word. None of them is AT&T.
    tags = set(text.matchAll(/(?<![\w$#])\$([A-Z]|[A-Za-z]{2,5}|[A-Za-z]{1,5}\.[A-Za-z])(?![\w$\\]|\.\w)/g)),
    listed = set(text.matchAll(/\((?:NASDAQ|NYSE|Nasdaq)(?:GS|GM|CM)?\s*:\s*([A-Z.]{1,6})\)/g)),
    beside = set(text.matchAll(/\(([A-Z]{1,5}(?:\.[A-Z])?)\)/g)),
    filed = new Set(about.map(norm)),
    hay = ` ${norm(text.replace(/\bAT&T\b/g, "ATT"))} `,
    found = new Map<string, Match>(),
    owners = new Map<string, Set<string>>(),
    known = new Set<string>(),
    // Companies judged by the words around their name instead of by the name alone.
    told = new Map(aliases.flatMap((a) => (a.kind === "symbol" && TELLING[a.norm] ? [[a.issuerId, TELLING[a.norm]!] as const] : [])));
  for (const a of aliases)
    if (a.kind !== "symbol") owners.set(a.norm, (owners.get(a.norm) ?? new Set()).add(a.issuerId));
    else if (beside.has(a.norm) || filed.has(a.norm)) known.add(a.issuerId);
  for (const a of aliases) {
    let m: Match | null = null;
    if (a.kind === "symbol") {
      if (tags.has(a.norm) || listed.has(a.norm)) m = { issuerId: a.issuerId, method: listed.has(a.norm) ? "exchange symbol" : "cashtag", status: "linked" };
      else if (TELLING[a.norm]) {
        const rule = TELLING[a.norm]!,
          filedUnder = known.has(a.issuerId) && rule.name.test(text),
          status = filedUnder ? "linked" : tell(rule, text);
        if (status) m = { issuerId: a.issuerId, method: filedUnder ? "name and ticker" : "name and context", status };
      }
    } else if (
      a.norm.length >= 3 &&
      (!EMPTY.has(a.norm) || known.has(a.issuerId)) &&
      (!told.has(a.issuerId) || !SHORT.has(a.norm)) &&
      hay.includes(` ${a.norm} `)
    ) {
      const everyday = ORDINARY.has(a.norm),
        alone = !everyday && (a.norm.includes(" ") || a.norm.length >= 9 || COINED.has(a.norm)),
        suffixed = [" inc ", " corp ", " corporation ", " plc ", ...(everyday ? [] : [" stock ", " shares "])].some((x) => hay.includes(` ${a.norm}${x}`));
      m = known.has(a.issuerId)
        ? { issuerId: a.issuerId, method: "name and ticker", status: "linked" }
        : { issuerId: a.issuerId, method: a.kind, status: owners.get(a.norm)!.size === 1 && (alone || suffixed) ? "linked" : "quarantined" };
    }
    if (m && (!found.has(a.issuerId) || (found.get(a.issuerId)!.status === "quarantined" && m.status === "linked"))) found.set(a.issuerId, m);
  }
  // Two companies called Orion: once it is clearly one of them, it is not a question about the other.
  const sure = new Set([...found.values()].flatMap((m) => (m.status === "linked" ? [told.get(m.issuerId)?.name.source] : [])));
  return [...found.values()].filter((m) => m.status === "linked" || !told.has(m.issuerId) || !sure.has(told.get(m.issuerId)!.name.source));
}
/** Tickers that are far more often a coin, or the Australian dollar, than a company in public posts. */
const COINS = new Set(
  "a ada apt arb atom avax bch bnb bonk btc doge dot etc eth fil hbar icp inj link ltc near op pepe sei sol sui tao ton trx uni xlm xrp zec".split(" "),
);
const MARKET =
  /\b(stocks?|shares (?:of|are|rose|fell|up|down|jump\w*|drop\w*|surg\w*|slid\w*|climb\w*)|shareholders?|investors?|earnings|quarterly|revenues?|guidance|nasdaq|nyse|dividend|buyback|merger|acquires?|acquisition|takeover|IPO|FDA|analysts?|price target|downgrade[sd]?|upgraded? to|layoffs|contract (?:worth|with|award\w*)|\$\d[\d.,]*\s?(?:million|billion|[mb]n?))\b/i;
const SHOPPING = /(#ad\b|\b(?:coupon|promo code|back in stock|restock|% off|affiliate|free shipping|add to cart)\b)/i;
/** Public posts mention brands all day. A name counts only beside market language, unless the owner chose the account. */
export function socialMatches(raw: string, aliases: AliasRow[], chosen = false): Match[] {
  if (!chosen && !readable(withoutLinks(raw))) return [];
  const linked = matchIssuers(raw, aliases).filter((m) => m.status === "linked"),
    text = withoutLinks(raw),
    coin = new Set(aliases.filter((a) => a.kind === "symbol" && COINS.has(a.norm)).map((a) => a.issuerId)),
    named = chosen || (MARKET.test(text) && !SHOPPING.test(raw));
  return linked.filter((m) => (m.method === "cashtag" ? !coin.has(m.issuerId) : m.method === "exchange symbol" || named));
}
