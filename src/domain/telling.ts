/**
 * Companies whose name is also something else. Spelling counts, words about the business speak for the company, and words about
 * the other meaning speak against it. Both at once, or neither, is not proof.
 */
interface Telling {
  /** The name as the company writes it. */
  name: RegExp;
  is: RegExp;
  not: RegExp;
}
const MONEY =
  "stocks?|shares|shareholders?|investors?|dividends?|buybacks?|earnings|revenues?|profits?|EPS|price targets?|upgraded?|downgraded?|analysts?|valuation|Q[1-4]|quarterly|guidance|outperforms?";
const any = (words: string, flags = "i") => new RegExp(`(?<![\\w-])(?:${words})(?![\\w-])`, flags);
/** By ticker, in lower case. */
export const TELLING: Record<string, Telling> = {
  // Not the travel document.
  v: {
    name: /\b(?:Visa|VISA)\b/,
    is: any(
      `${MONEY}|Visa['’]s|Visa Direct|Mastercard|American Express|Amex|PayPal|payments?|(?:credit|debit|bank|payment) cards?|card (?:networks?|issuers?|fees|spending)|merchants?|retailers?|swipe fees?|interchange|e-commerce|(?:consumer|holiday|online|retail|card) spending|checkout|transactions?|fintechs?|stablecoins?|crypto|antitrust|tokenization`,
    ),
    not: any(
      `visas|visa-(?:free|waiver|exempt)|visa (?:free|waivers?|appl\\w+|holders?|bulletin|bans?|fees?|lotter\\w+|restrictions?|requirements?|polic\\w+|rules?|on arrival|interviews?|status|overstay\\w*|processing|approvals?|denials?|delays?|issuance|sponsor\\w*|program\\w*|system|categor\\w+|reforms?|crackdown|curbs?|revocations?)|(?:work|worker|student|tourist|travel|entry|transit|business|investor|spouse|golden|gold|skilled|talent|nomad|temporary|guest|exit|schengen|k|j-1|f-1|o-1|l-1|eb-5|h-?1-?b|h-?2-?[ab]) visa|h-?1-?b|h-?2-?[ab]|eb-5|immigra\\w+|migrants?|embass\\w+|consula\\w+|passports?|green cards?|gold card|foreign (?:workers?|students?|nationals?|talent)|deport\\w*|asylum|State Department|citizenship|residency|tourists?`,
    ),
  },
  // Not blood pressure, and not hundredths of a percent.
  bp: {
    name: /(?<![\w&/-]|\d\s?)BP(?![\w&/-])/,
    is: any(
      `${MONEY}|BP['’]s|oil|gas|energy|crude|petrol\\w*|gasoline|diesel|fuels?|LNG|refiner\\w*|refining|drill\\w*|offshore|oilfields?|wells?|barrels?|pipelines?|North Sea|Gulf of \\w+|wind farms?|solar|hydrogen|EV charg\\w+|Castrol|Lightsource|Shell|SHEL|Exxon\\w*|XOM|Chevron|CVX|TotalEnergies|TTE|Equinor|ConocoPhillips|Eni|Elliott|takeover|stake|CEO|divest\\w*`,
    ),
    not: any("blood pressure|systolic|diastolic|hypertension|mmHg|basis points?|rate (?:cuts?|hikes?)|BP monitors?|before present|heart rate"),
  },
  // The Swiss shoe maker, not the word.
  onon: {
    // "ON" in capitals is ON Semiconductor.
    name: /\bOn (?:Holding|Running)\b|\bOn['’]s\b|\b(?:Nike|Hoka|Deckers|Adidas|Asics|Brooks|Lululemon|Birkenstock)(?:,| and| vs\.?| versus|, and) On(?=['’.,:;!?]|$| (?:stock|shares|sneakers|shoes)\b)|(?:^|[.:!?] )On (?:vs\.?|versus) (?:Nike|Hoka|Deckers|Adidas)/,
    is: /\bON(?:ON)\b|\bOn Holding(?: AG\b|['’]s\b| (?:Stock|Shares) (?:Is|Are|Rises?|Rose|Jumps?|Jumped|Surges?|Surged|Gains?|Gained|Falls?|Fell|Drops?|Dropped|Slides?|Slid|Sinks?|Sank|Tumbles?|Tumbled|Soars?|Soared|Pops?|Climbs?|Looks?)\b| (?:Beats?|Raises?|Posts?|Reports?|Lifts?|Cuts?|Misses|Names|Appoints|Launches|Opens)\b)|\b(?:shoes?|footwear|sneakers?|sportswear|athletic wear|running brand|Hoka|Nike|Deckers|Adidas|Asics|Federer|Zendaya|Cloudmonster|Cloudtec|LightSpray)\b/i,
    not: /\b(?:[Kk]eep|[Kk]eeps|[Kk]ept|[Ff]ocus(?:ed)?|[Ii]nsists?|[Pp]lans?|[Cc]arr(?:y|ies)) On (?:Holding|Running)\b|\bon (?:holding|running)\b|\bOn Holding (?:Stocks|Rates|Cash|Bonds|Gold|Interest|Onto|On|Off|Steady|Back|Their|His|Her|Its|The|A)\b/,
  },
  // The builder of ports and bridges.
  orn: {
    name: /\b(?:Orion|ORION)\b/,
    is: any(
      "Orion Group Holdings|ORN|marine (?:construction|contractors?|infrastructure)|dredging|concrete|docks?|drydocks?|piers?|port (?:project|expansion|contract)s?|bridges?|Pearl Harbor",
    ),
    not: any(
      "NASA|Artemis|spacecraft|capsule|moon|lunar|astronauts?|Lockheed|nebula|constellation|telescope|carbon black|Orion (?:Energy Systems|Digital|Properties|Office|Pharma|Oyj|Corporation|Minerals|Breweries|Advisor|Engineered|S\\.?A)\\.?",
    ),
  },
  // The maker of carbon black.
  oec: {
    name: /\b(?:Orion|ORION)\b/,
    is: any(
      "Orion S\\.?A\\.?|Orion Engineered Carbons?|OEC|carbon black|specialty (?:carbons?|chemicals?)|conductive (?:carbons?|additives?)|tire makers?|rubber",
    ),
    not: any(
      "NASA|Artemis|spacecraft|capsule|moon|lunar|astronauts?|Lockheed|nebula|constellation|telescope|dredging|marine construction|Orion (?:Energy Systems|Digital|Properties|Office|Pharma|Oyj|Corporation|Minerals|Breweries|Advisor|Group)",
    ),
  },
};
/** Linked, worth asking about, or not about this company at all. */
export function tell(rule: Telling, text: string): "linked" | "quarantined" | null {
  if (!rule.name.test(text)) return null;
  const is = rule.is.test(text),
    not = rule.not.test(text);
  if (is === not) return "quarantined";
  return is ? "linked" : null;
}
