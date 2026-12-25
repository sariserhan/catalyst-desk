const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...o });
const T = f({ hour: "numeric", minute: "2-digit" }),
  DT = f({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
  D = f({ weekday: "short", month: "short", day: "numeric" });
type When = Date | string | number | null | undefined;
const d = (x: When) => (x === null || x === undefined ? null : new Date(x));
export const time = (x: When) => (d(x) ? `${T.format(d(x)!)} ET` : "unknown"),
  dateTime = (x: When) => (d(x) ? `${DT.format(d(x)!)} ET` : "unknown"),
  day = (x: When) => (d(x) ? D.format(d(x)!) : "unknown");
export const plainDay = (x: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${x}T00:00:00Z`));
export const shortDay = (x: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${x}T00:00:00Z`));
export const usd = (x: number | null | undefined, n = 2) =>
  x === null || x === undefined || Number.isNaN(x)
    ? "unavailable"
    : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: n, maximumFractionDigits: n }).format(x).replace("-", "−");
export const big = (x: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(x);
export const pct = (x: number | null | undefined, n = 1) =>
  x === null || x === undefined || Number.isNaN(x) ? "unavailable" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(n)}%`;
export function ago(x: When, now: Date) {
  const t = d(x);
  if (!t) return "unknown";
  const s = Math.max(0, (+now - +t) / 1000);
  return s < 90
    ? `${Math.round(s)}s ago`
    : s < 5400
      ? `${Math.round(s / 60)}m ago`
      : s < 129600
        ? `${Math.round(s / 3600)}h ago`
        : `${Math.round(s / 86400)}d ago`;
}
export const STATE: Record<string, { label: string; tone: Tone; next: string; plain: string }> = {
  paper_candidate: {
    label: "Paper candidate",
    tone: "good",
    next: "Try a paper trade",
    plain:
      "The news is solid and recent, and the price has not run away yet. It passes every rule, so it is good enough to practise on with pretend money. It is not a promise that the price will rise.",
  },
  watching: {
    label: "Watching",
    tone: "open",
    next: "Watch",
    plain:
      "Something interesting happened, but at least one rule is not met yet. Nothing to do now. Keep an eye on it and see whether the missing piece arrives.",
  },
  extended: {
    label: "Extended",
    tone: "open",
    next: "Do nothing",
    plain: "The price already jumped on this news. Buying after a big jump often means paying too much, so the app says to leave it alone.",
  },
  avoid: {
    label: "Avoid",
    tone: "bad",
    next: "Do nothing",
    plain: "Something about this counts clearly against it, such as bad news, a denied story or a stock too risky to trade. Leave it alone.",
  },
  data_unavailable: {
    label: "Data unavailable",
    tone: "open",
    next: "Investigate",
    plain: "A fact the rules need, usually a current price, is missing. The app will not guess. This often clears up when the market opens.",
  },
  no_setup: {
    label: "No setup",
    tone: "plain",
    next: "Do nothing",
    plain: "There is news, but it is too small, too old or too uncertain to act on. Most news ends up here, and that is normal.",
  },
};
export const STAGE: Record<string, { label: string; tone: Tone; plain: string }> = {
  confirmed: { label: "Confirmed", tone: "good", plain: "the company or an official source said it" },
  reported: { label: "Reported, unconfirmed", tone: "open", plain: "a news outlet said it, but the company has not" },
  unverified: { label: "Unverified", tone: "open", plain: "only a rumor so far" },
  denied: { label: "Denied", tone: "bad", plain: "the company said it is not true" },
  disputed: { label: "Disputed", tone: "bad", plain: "sources contradict each other" },
  expired: { label: "Expired", tone: "plain", plain: "nothing new for three trading days, so it was dropped" },
  superseded: { label: "Superseded", tone: "plain", plain: "replaced by a newer or corrected entry" },
};
export type Tone = "good" | "open" | "bad" | "plain";
export const TIER: Record<string, string> = {
  primary: "Original source",
  accountable: "Attributed report",
  social: "Social post",
  aggregate: "Aggregate count",
  owner: "Added by you",
};
export const words = (s: string) => {
  const x = s.replaceAll("_", " ");
  return x[0]!.toUpperCase() + x.slice(1);
};
const TURN: Record<string, string> = { customer: "supplier", supplier: "customer" };
/** A stored link says what the second company is to the first. On the second company's page it is read the other way round. */
export const roleOf = (r: { kind: string; outward: boolean }) => (r.outward ? r.kind : (TURN[r.kind] ?? r.kind));
/** SentiSense adds what is usual, where the talk is, and its tone. Other services give a count only. */
export function talkOf(a: { usual?: number | null; tone?: string | null; shares?: { where: string; share: number }[] | null }): string {
  const tone = { Bullish: "mostly hopeful", Bearish: "mostly worried", Neutral: "mixed" }[a.tone ?? ""],
    parts = [
      a.usual != null ? `usually about ${a.usual} a day` : "",
      (a.shares ?? [])
        .filter((s) => s.share > 0)
        .sort((x, y) => y.share - x.share)
        .slice(0, 3)
        .map((s) => `${s.where} ${s.share}%`)
        .join(", "),
      tone ? `tone ${tone}` : "",
    ].filter(Boolean);
  return parts.length ? ` (${parts.join("; ")})` : "";
}
