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
export const STATE: Record<string, { label: string; tone: Tone; next: string }> = {
  paper_candidate: { label: "Paper candidate", tone: "good", next: "Paper trade" },
  watching: { label: "Watching", tone: "open", next: "Watch" },
  extended: { label: "Extended", tone: "open", next: "Do nothing" },
  avoid: { label: "Avoid", tone: "bad", next: "Do nothing" },
  data_unavailable: { label: "Data unavailable", tone: "open", next: "Investigate" },
  no_setup: { label: "No setup", tone: "plain", next: "Do nothing" },
};
export const STAGE: Record<string, { label: string; tone: Tone }> = {
  confirmed: { label: "Confirmed", tone: "good" },
  reported: { label: "Reported, unconfirmed", tone: "open" },
  unverified: { label: "Unverified", tone: "open" },
  denied: { label: "Denied", tone: "bad" },
  disputed: { label: "Disputed", tone: "bad" },
  expired: { label: "Expired", tone: "plain" },
  superseded: { label: "Superseded", tone: "plain" },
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
