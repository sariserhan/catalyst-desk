import type { Credit } from "./decide";
import { norm } from "./identity";
export type Tier = "primary" | "accountable" | "social" | "aggregate" | "owner";
export type Stage = "unverified" | "reported" | "confirmed" | "denied" | "disputed" | "expired" | "superseded";
export interface Extracted {
  family: string;
  direction: "positive" | "negative" | "mixed" | "unknown";
  stage: Stage;
  denial: boolean;
  manipulation: boolean;
  facts: { amount?: number; currency?: string; amountKind?: "committed" | "ceiling" | "unknown"; months?: number; shared?: boolean; insiderCode?: string };
  materiality: Credit;
  materialityRule: string;
  surprise: Credit;
  surpriseRule: string;
}
/** First match wins, so the narrower families come first. */
const FAMILIES: [string, RegExp][] = [
  ["financing", /\b(public offering|secondary offering|registered direct|at-the-market|convertible notes?|shelf registration|prospectus|dilut\w+)\b/i],
  ["merger", /\b(merger|acqui(?:re|res|red|sition)|takeover|buyout|tender offer|strategic alternatives)\b/i],
  ["buyback", /\b(buyback|repurchase (?:program|authorization)|share repurchase)\b/i],
  [
    "guidance",
    /\b(guidance|(?:raises?|raised|cuts?|lowers?|lowered|reaffirms?|reiterates?|withdraws?|issues?|updates?|boosts?|trims?|hikes?|slashes) (?:[\w%$.'’-]+ ){0,5}(?:outlook|forecasts?)|(?:full[- ]year|annual|quarter\w*|revenue|sales|profit|earnings|FY\s?\d*) (?:outlook|forecasts?))\b/i,
  ],
  ["earnings", /\b(earnings|quarterly results|(?:first|second|third|fourth)[- ]quarter (?:results|revenue))\b/i],
  ["regulatory", /\b(FDA|approval|approves|clearance|clinical trial|phase [123]|complete response letter|antitrust|investigation)\b/i],
  [
    "insider",
    /\b((?:CEO|CFO|COO|chief executive|chief financial officer|director|chair\w*)\b[^.?!]{0,40}\b(?:sold|sells|bought|buys)\b[^.?!]{0,40}\b(?:stock|shares)|form 4|insiders? (?:buy\w*|bought|purchas\w*|s[eo]ll?\w*|trad\w*|transactions?|acquired)|open[- ]market purchase|beneficial owner(?:ship)?|13D|13G)\b/i,
  ],
  [
    "contract",
    /\b(contracts?|awarded (?:an? |the )?(?:US\$|\$|€|£|(?:[\w-]+ ){0,5}(?:order|deal|grant|task order|agreement|ceiling|program|work))|purchase order|procurement|supply agreement|customer agreement|selected by)\b/i,
  ],
  [
    "management",
    /\b(resigns?|resignation|appoint(?:s|ed|ment)|steps? down|stepping down|succeeds?|ousted|interim (?:CEO|CFO|chief)|(?:names?|named|hires?|hired|new|departing|departs?|retir\w+) (?:[\w.'’-]+ ){0,4}(?:CEO|CFO|COO|chief executive|chief financial officer|president)|(?:CEO|CFO|chief executive|chief financial officer) (?:[\w.'’-]+ ){0,3}(?:to (?:retire|leave|depart|step)|retires?|departs?|leaves|is leaving|fired|dies))\b/i,
  ],
  ["product", /\b(launch(?:es|ed)?|unveils?|introduces?|recall(?:s|ed)?)\b/i],
];
const NEGATIVE =
  /\b(cuts?|lowers?|reduces?|withdraws?|misses|declines?|terminat\w+|cancel\w*|recall\w*|resigns?|rejects?|halts?|investigation|complete response letter|bankruptcy|delay\w*|dilut\w+|public offering)\b/i;
const POSITIVE =
  /\b(raises?|increases?|awarded|wins?|won|approv(?:es|ed|al)|exceeds?|beats?|record|signs?|signed|expands?|selected|secures?|repurchase|buyback|to be acquired)\b/i;
const DENIAL = /\b(den(?:y|ies|ied)|no such (?:agreement|talks|discussions|contract)|not in (?:talks|discussions)|false reports?|untrue|refut\w+)\b/i;
const HEDGED = /\b(rumou?r\w*|reportedly|sources say|may be|could be|in talks|considering|exploring|speculation|hearing that)\b/i;
const PROMO =
  /\b(guaranteed (?:gains?|returns?|profits?)|100x|to the moon|can(?:'|no)t lose|get in before|pump (?:group|incoming)|join (?:my|our) (?:discord|telegram))\b/i;

export function money(text: string): { amount: number; currency: string } | null {
  const m = /(US\$|\$|€|£)\s?(\d[\d,]*(?:\.\d+)?)\s*(billion|million|thousand|bn|mm|m|b|k)?\b/i.exec(text);
  if (!m) return null;
  const unit = (m[3] ?? "").toLowerCase(),
    scale = /^b/.test(unit) ? 1e9 : /^m/.test(unit) ? 1e6 : /^(t|k)/.test(unit) ? 1e3 : 1;
  return { amount: Number(m[2]!.replaceAll(",", "")) * scale, currency: m[1] === "€" ? "EUR" : m[1] === "£" ? "GBP" : "USD" };
}
const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
export function months(text: string): number | null {
  const m = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)[- ](year|month)s?\b/i.exec(text);
  return m ? (WORDS[m[1]!.toLowerCase()] ?? Number(m[1])) * (m[2]!.toLowerCase() === "year" ? 12 : 1) : null;
}
export interface ExtractContext {
  tier: Tier;
  formType?: string | null;
  trailingRevenue?: number | null;
  insiderCode?: string | null;
  priorValue?: { low: number; high: number } | null;
  newValue?: number | null;
  scheduled?: boolean;
  /** Set by a source whose record already says what kind of news it is, so words in a study's name are not read as news. */
  known?: { family: string; direction: Extracted["direction"] };
}

/** Market-size reports and shareholder-suit adverts name companies without reporting anything about them. */
const NOISE =
  /\b(market (?:size|share|research|reports?|analysis|forecasts?|outlook)\b|(?:market|industry)\b.{0,40}\b(?:to (?:reach|hit|surpass|grow|exceed)|forecast to|worth|valued)\b|CAGR|key players|global strategic business report|class action|shareholder alert|deadline alert|law (?:firm|offices)|token(?:ized|ised) (?:stock|shares)|investors? (?:who|with) (?:lost|losses|suffered))/i;
/** Opinion, recaps and questions discuss old news. The event itself arrives in its own headline. */
const COMMENTARY =
  /(\?\s*$|\?\s+(?:here|what|why|take)|^(?:why|how|is|are|should|can|could|will|what|where|do|does|here['’]s|\d+ (?:[\w-]+ )?(?:ETFs?|stocks?|reasons?|things|ways|takeaways|beneficiaries|winners|losers|companies|names))\b|\blater said\b|\bhere['’]s (?:what|why|how)\b|\bhinges on\b|\bsince (?:its |the )?last earnings\b|\bpre-earnings\b|\bshould you buy\b|\btake profits\b|\bstock to (?:buy|watch)\b|\b(?:top|best) (?:stocks?|research|picks?)\b|\bstocks to (?:buy|watch)\b|\blooking beyond\b|\bif they looked\b|\bdeal math\b|\bbull(?:ish)? case\b|\bbear(?:ish)? case\b|\bversus\b|\bvs\.? |\bresults analysis\b|\bcould be a\b|\b(?:insider )?buying and selling reveals\b|\((?:rating )?(?:up|down)grade\)|\brisks? remains?\b|^[‘“"'].+[’”"],? says\b|\b(?:shares|stock) (?:soared|jumped|surged|rose|climbed|fell|dropped|slid) (?:following|after)\b)/i;
/** An analyst's rating is an opinion about the company. */
const RATING =
  /(\b(?:price targets?|(?:up|down)graded? to|initiat\w+ (?:at|coverage))\b|^(?:Raymond James|Goldman(?: Sachs)?|Morgan Stanley|J\.?P\.? ?Morgan|Citi(?:group)?|Barclays|UBS|Jefferies|Evercore(?: ISI)?|Wells Fargo|BofA|Bank of America|Deutsche Bank|Piper Sandler|Oppenheimer|Needham|Stifel|KeyBanc|Bernstein|Wedbush|Mizuho|TD Cowen|HSBC|RBC(?: Capital)?|BMO(?: Capital)?|Truist|Baird|Loop Capital|Citizens|Argus) (?:lifts|cuts|upgrades|downgrades|raises|lowers|starts|initiates|reiterates|maintains|boosts|trims)\b|\bsays (?:[\w.]+ ){0,4}(?:analyst|ISI|strategist)\b)/i;
/** A date is announced here. The results come later. */
const DATE_ONLY =
  /\b(?:(?:earnings|results|release|conference call) (?:release )?date|sets? date for|to (?:host|hold|webcast) (?:[\w-]+ ){0,6}(?:call|webcast))\b/i;
/** Several unrelated stories in one post or headline. Each has its own source. */
const ROUNDUP = /(\(podcast\)|\bpodcast:|\b(?:news|morning|daily|weekly|market) (?:round-?up|wrap|recap|brief(?:ing)?)\b|\bheadlines:)/i;
/** A track record or a trading screen describes the past. */
const STATISTIC = /\b(?:of (?:its|the|their) last \d+ (?:reports?|quarters?|earnings))\b/i;
/** An investment case in a post is an opinion, unless the post also says what happened. */
const THESIS =
  /\b(valuation|attractive|asymmetric|on our radar|analysts target|\d+d SMA|sharpe|overvalued|undervalued|bullish|bearish|price action|risk[-/]reward|income-and-growth)\b/i;
const HAPPENED =
  /\b(announc(?:es|ed)|agree[sd] (?:\w+ ){0,4}to|signs|signed|awarded|wins|won|files|filed|prices|priced|completes|completed|acquires|to acquire|FDA (?:approves|approved|clears|cleared|accepts|accepted|rejects|rejected)|reports (?:Q[1-4]|(?:first|second|third|fourth)|earnings|results|quarterly)|resigns|resigned|appoints|appointed|raises|raised|cuts|launches|launched)\b/i;
/** Earnings are an event when results are out or due, not whenever the word appears. */
const RESULTS =
  /\b(reports?|reported|reporting|posts?|posted|announc\w+|releas\w+|delivers|delivered|beats?|miss(?:es|ed)?|tops?|topped|results|rises?|rose|falls?|fell|jumps?|jumped|surges?|surged|drops?|dropped|climbs?|climbed|grows?|grew|swings?|exceeds?|exceeded)\b/i;
/** A launch mentioned only as the time before or after something else. */
const PASSING_LAUNCH = /\b(?:following|after|before|ahead of|since|despite|upcoming)(?: [\w-]+){0,3} launch(?:es)?\b|\blaunch (?:cycle|date|window|pad)\b/gi;
function reportsNothing(title: string, body: string, scope: string, family: string, tier: Tier): boolean {
  if (NOISE.test(title) || ROUNDUP.test(title) || STATISTIC.test(title) || DATE_ONLY.test(title)) return true;
  if (RATING.test(title)) return true;
  // A fund's letter to its investors looks back at the quarter.
  if (tier === "accountable" && /\binvestor letter\b/i.test(body)) return true;
  if (tier === "social" && family === "regulatory" && !HAPPENED.test(scope)) return true;
  if (tier === "accountable" ? COMMENTARY.test(title) : THESIS.test(scope) && !HAPPENED.test(scope)) return true;
  return (family === "earnings" && !RESULTS.test(scope)) || (family === "product" && familyOf(scope.replace(PASSING_LAUNCH, " ")) === "other");
}
/** The step a regulator or a trial has reached. */
const STEPS: [string, RegExp][] = [
  ["setback", /\b(complete response letter|reject(?:s|ed)|refus(?:es|ed)|clinical hold|declines? to approve)\b/i],
  ["trial", /\b(?:(?:met|meets?|misse[sd]|fail\w*) (?:[\w-]+ ){0,4}endpoints?|trial data|topline)\b/i],
  ["review", /\b(accept(?:s|ed)|priority review|(?:begins?|starts?|opens?) (?:\w+ )?review|under review)\b/i],
  ["approval", /\b(approv(?:es|ed|al)|clears|cleared|clearance)\b/i],
];
const stepOf = (title: string) => STEPS.find(([, re]) => re.test(title))?.[0] ?? null;
const PLAIN = new Set(
  "grant grants granted accelerated developed premarket trading investing monday tuesday wednesday thursday friday american americans european united states health company nasdaq the and for with from after its his her new more first gets get got wins win says fda ema european food drug drugs administration regulator regulators accept accepts accepted priority review reviews begin begins start starts open opens under approve approves approved approval clear clears cleared clearance reject rejects rejected complete response letter filing application submission treatment therapy therapies medicine patients disease cancer trial trials phase data study results stock stocks shares conditional expanded use gains rise rises amid over into inc corp company".split(
    " ",
  ),
);
/** Conditions and medicines, recognised by their endings. */
const MEDICAL = /^(?!diagnosis$|diploma$|academia$|oklahoma$|tacoma$)[a-z]{3,}(?:oma|itis|emia|osis|pathy|mab|nib)$/;
export interface Told {
  title: string;
  body: string;
}
/**
 * Two stories about one company report the same regulatory step when their headlines share a product, partner or condition,
 * when one headline names something the other's text also names, or when both texts give the same condition. `issuer` is left out because both name it.
 */
export function sameStep(a: Told, b: Told, issuer: string): boolean {
  const step = stepOf(a.title),
    own = new Set(norm(issuer).split(" ")),
    useful = (w: string) => w.length > 2 && !PLAIN.has(w) && !own.has(w),
    words = (t: string) => new Set(norm(t).split(" ").filter(useful)),
    // A capital inside a sentence marks a name.
    names = (t: string) => new Set([...t.matchAll(/(?<=[a-z,'’$-] ?)\b[A-Z][A-Za-z]{4,}/g)].map((m) => norm(m[0])).filter(useful)),
    meets = (x: Set<string>, y: Set<string>) => [...x].some((w) => y.has(w)),
    medical = (t: Told) => new Set([...words(`${t.title} ${t.body}`)].filter((w) => MEDICAL.test(w)));
  if (!step || step !== stepOf(b.title)) return false;
  return meets(words(a.title), words(b.title)) || meets(names(a.title), names(b.body)) || meets(names(b.title), names(a.body)) || meets(medical(a), medical(b));
}
/** The company being bought, when the headline states it. It keeps one deal from becoming several events. */
export function dealTarget(title: string): string | null {
  // "Acme to be acquired by Beta" and "Acme stock soars on Beta acquisition deal" name the target first.
  const passive =
    /^((?:[A-Z][\w&.'’-]*\s){1,4}?)(?:(?:[Tt]o [Bb]e|[Aa]grees [Tt]o [Bb]e|[Ii]s [Bb]eing) (?:[Aa]cquired|[Bb]ought|[Tt]aken [Pp]rivate)\b|(?:[Ss]tock|[Ss]hares|[Uu]nits) (?:[Ss]oars?|[Jj]umps?|[Ss]urges?|[Rr]ises?|[Cc]limbs?|[Rr]ockets?) (?:[Oo]n|[Aa]fter) .*\b(?:acquisition|takeover|buyout)\b)/.exec(
      title,
    );
  if (passive) return passive[1]!.trim();
  const m =
    /\b(?:[Aa]cquires?|ACQUIRES?|[Aa]cquiring|[Aa]cquisition [Oo]f|[Bb]uys|[Tt]o [Bb]uy|[Mm]erges? [Ww]ith|[Mm]erger [Ww]ith|[Tt]akeover [Oo]f)\s+((?:[A-Z][\w&’'-]*(?:\.[a-z]{2,3}\b)?\s?){1,4})/.exec(
      title,
    );
  if (!m) return null;
  const words = m[1]!.trim().split(/\s+/),
    stop = words.findIndex((w) => /^(To|For|In|And|With|As|At|From|On|The|Amid|After|Over|By|Into|Stock|Shares|Deal|Stake)$/.test(w)),
    name = (stop < 0 ? words : words.slice(0, stop)).join(" ").replace(/['’]s$/, "");
  return name.length >= 3 ? name : null;
}
/**
 * The numbered items of a current report have fixed meanings set by the SEC, so they outrank the words around them.
 * Bankruptcy, a debt called early, a write-down, a delisting notice and accounts that can no longer be relied on are always bad news.
 */
const BAD_ITEMS = new Set(["1.03", "2.04", "2.06", "3.01", "4.02"]),
  /** Staff, bylaws, votes, nominations and attachments. Their wording ("appointed", "approved") says nothing good about the business. */
  ROUTINE_ITEMS = new Set(["3.03", "5.02", "5.03", "5.05", "5.07", "5.08", "9.01"]);
export function filingItems(text: string): "bad" | "routine" | null {
  // Only a heading counts: a number followed by its title, not a mention inside a sentence.
  const found = [...text.matchAll(/\bItem\s+(\d\.\d\d)\b\.?\s*(?=[A-Z])/g)].map((m) => m[1]!);
  return found.some((x) => BAD_ITEMS.has(x)) ? "bad" : found.length && found.every((x) => ROUTINE_ITEMS.has(x)) ? "routine" : null;
}
const NOTE =
    /\b(?:pricing supplement|product supplement|underlying supplement|index supplement|medium[- ]term notes|structured (?:notes|investments)|market[- ]linked|auto[- ]?callable|linked to the|(?:contingent (?:coupon|income|interest)|buffered|barrier|leveraged|digital|trigger|callable|fixed rate|floating rate|step[- ]up)\b[^.]{0,80}\b(?:notes|securities|certificates)|(?:notes|securities|certificates)\b[^.]{0,60}\blinked to)\b/i,
  SHARES = /\bconvertible\b|\bat[- ]the[- ]market\b|\bshares? offered by\b|\b(?:we are|is) offering\b[^.]{0,60}\b(?:shares|units|warrants)\b/i;
/**
 * Banks sell notes to savers under the same form names that other companies use to sell new shares, dozens a day. These create no shares, so they are
 * no news about the bank. The filing has to say it is such a note, and anything that sells or converts into shares never counts as one.
 */
export const bankNote = (formType: string | null | undefined, text: string) => /^424B[2358]/.test(formType ?? "") && NOTE.test(text) && !SHARES.test(text);
export const familyOf = (text: string) => FAMILIES.find(([, re]) => re.test(text))?.[0] ?? "other";
export function extract(title: string, body: string, ctx: ExtractContext): Extracted {
  const text = `${title}. ${body}`,
    // An article mentions many things in passing. Its headline says what happened. Filings, posts and your own notes are read whole.
    scope = ctx.formType || ctx.tier === "social" || ctx.tier === "owner" ? text : title,
    note = bankNote(ctx.formType, text),
    denial = !ctx.known && !note && DENIAL.test(scope);
  let family = familyOf(scope);
  if (!ctx.formType && ["accountable", "social"].includes(ctx.tier) && reportsNothing(title, body, scope, family, ctx.tier)) family = "other";
  if (ctx.insiderCode || ctx.formType === "4") family = "insider";
  if (/^(S-3|S-1|424B)/.test(ctx.formType ?? "")) family = "financing";
  const neg = NEGATIVE.test(scope),
    pos = POSITIVE.test(scope);
  let direction: Extracted["direction"] = neg && pos ? "mixed" : neg ? "negative" : pos ? "positive" : "unknown";
  // Only code P is an open-market purchase. Grants (A), exercises (M) and the rest are not a buying signal.
  if (family === "insider") direction = ctx.insiderCode === "P" ? "positive" : "unknown";
  if (family === "financing") direction = "negative";
  const items = ctx.formType?.startsWith("8-K") ? filingItems(text) : null;
  if (items === "bad") {
    direction = "negative";
    if (family === "other") family = "regulatory";
  } else if (items === "routine" && direction !== "negative" && family !== "financing") direction = "unknown";
  if (note) [family, direction] = ["other", "unknown"];
  if (denial) direction = "negative";
  if (ctx.known) ({ family, direction } = ctx.known);
  const stage: Stage = denial
    ? "denied"
    : ctx.tier === "primary"
      ? !ctx.known && HEDGED.test(title)
        ? "reported"
        : "confirmed"
      : ctx.tier === "accountable"
        ? "reported"
        : "unverified";
  const facts: Extracted["facts"] = {},
    cash = money(text),
    term = months(text);
  if (ctx.insiderCode) facts.insiderCode = ctx.insiderCode;
  if (cash) {
    Object.assign(facts, cash);
    facts.shared =
      /\b(multiple[- ]award|shared (?:contract|ceiling|procurement)|one of (?:\w+ )?(?:companies|contractors|vendors)|IDIQ|indefinite[- ]delivery)\b/i.test(
        text,
      );
    facts.amountKind =
      facts.shared || /\b(ceiling|up to|maximum|not[- ]to[- ]exceed|potential value|option years?)\b/i.test(text)
        ? "ceiling"
        : /\b(firm[- ]fixed|obligated|committed|binding|non-cancell?able)\b/i.test(text)
          ? "committed"
          : "unknown";
  }
  if (term) facts.months = term;
  return { family, direction, stage, denial, manipulation: PROMO.test(text), facts, ...material(family, facts, ctx), ...surprise(family, ctx) };
}
function material(family: string, f: Extracted["facts"], ctx: ExtractContext): { materiality: Credit; materialityRule: string } {
  const r = (materiality: Credit, materialityRule: string) => ({ materiality, materialityRule });
  if (family === "insider") return f.insiderCode === "P" ? r(0.5, "Open-market purchase disclosed") : r(0, "Not an open-market purchase");
  if (f.amountKind === "ceiling") return r(null, f.shared ? "Shared ceiling: this issuer's share is unknown" : "Maximum value only: committed amount unknown");
  if (f.amountKind === "committed" && f.amount && f.months && f.currency === "USD" && ctx.trailingRevenue && ctx.trailingRevenue > 0) {
    const share = (f.amount * 12) / Math.max(12, f.months) / ctx.trailingRevenue,
      pct = `${(share * 100).toFixed(1)}% of trailing revenue a year, committed`;
    return r(share >= 0.05 ? 1 : share >= 0.01 ? 0.5 : 0, pct);
  }
  if (family === "guidance" && ctx.priorValue && ctx.newValue) {
    const mid = (ctx.priorValue.low + ctx.priorValue.high) / 2,
      d = Math.abs(ctx.newValue / mid - 1);
    return r(d >= 0.05 ? 1 : d >= 0.01 ? 0.5 : 0, `${(d * 100).toFixed(1)}% change from prior guidance on the same basis`);
  }
  return r(null, "Economic terms unknown");
}
function surprise(family: string, ctx: ExtractContext): { surprise: Credit; surpriseRule: string } {
  if (ctx.priorValue && ctx.newValue)
    return ctx.newValue > ctx.priorValue.high || ctx.newValue < ctx.priorValue.low
      ? { surprise: 1, surpriseRule: "Outside the dated prior range" }
      : { surprise: 0, surpriseRule: "Within the dated prior range" };
  if (family === "earnings" || family === "guidance") return { surprise: null, surpriseRule: "No documented expectation to compare with" };
  return ctx.scheduled ? { surprise: 0, surpriseRule: "Already scheduled or known" } : { surprise: 0.5, surpriseRule: "New unscheduled detail" };
}
