/** Trades by people who run a company, own a large part of it, or sit in Congress. They never feed a score or a trading rule. */
export type Side = "buy" | "sell";
export type Act = Side | "tax" | "options" | "gift" | "grant" | "other";
/** By official SEC code. Shares kept back for tax are not a decision to sell, although some services label them as sales. */
export const actOf = (code: string | null | undefined): Act =>
  (({ P: "buy", S: "sell", F: "tax", M: "options", X: "options", G: "gift", A: "grant" }) as Record<string, Act>)[code ?? ""] ?? "other";
/** A fund that owns a tenth of a company is an insider by law, but it does not run the company. */
export const runsIt = (title: string | null | undefined) => {
  const t = (title ?? "")
    .replace(/10%\s*owner/gi, "")
    .replace(/[\s,;]+/g, " ")
    .trim();
  return t !== "" && !(/10%\s*owner/i.test(title ?? "") && /^director$/i.test(t));
};
export interface CongressTrade {
  symbol: string;
  who: string;
  /** For example "House, Democrat, PA". */
  seat: string;
  /** Spouse, Joint or Dependent when it was not the member alone. */
  owner: string | null;
  side: Side;
  low: number | null;
  high: number | null;
  traded: string;
  told: string;
}
const key = (t: CongressTrade) => [t.symbol, t.who, t.owner, t.side, t.low, t.traded].join("|");
/** Each reply holds only the newest few, so they are added to what earlier days brought. */
export function gather(old: CongressTrade[], fresh: CongressTrade[], since: string, most = 120): CongressTrade[] {
  return [...new Map([...old, ...fresh].map((t) => [key(t), t])).values()]
    .filter((t) => t.told >= since)
    .sort((a, b) => b.told.localeCompare(a.told) || b.traded.localeCompare(a.traded) || a.who.localeCompare(b.who) || a.symbol.localeCompare(b.symbol))
    .slice(0, most);
}
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
