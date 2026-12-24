import type { Db } from "@/server/db";
const DAY = 86_400_000;
export interface Reservation {
  id: string;
  provider: string;
}
/**
 * Adanos allowance. Counts reserved and spent calls together inside a row lock, so concurrent callers cannot overshoot.
 * Without a trustworthy provider reset the window is a rolling 31 days.
 */
export async function reserve(
  sql: Db,
  o: { provider: string; cap: number; cost: number; purpose: "scan" | "investigation"; now: Date; reserveForScans?: number },
): Promise<Reservation | null> {
  return sql.begin(async (tx) => {
    await tx`insert into desk.quota_buckets (provider, window_start, window_end, cap) values (${o.provider}, ${o.now}, ${new Date(o.now.getTime() + 31 * DAY)}, ${o.cap}) on conflict do nothing`;
    const [b] = await tx<{ provider_limit: number | null; provider_remaining: number | null; provider_reset: Date | null }[]>`
      select provider_limit, provider_remaining, provider_reset from desk.quota_buckets where provider = ${o.provider} for update`;
    const trusted = b!.provider_reset && b!.provider_reset > o.now && b!.provider_reset.getTime() - o.now.getTime() <= 32 * DAY;
    // A reset only ever narrows what we count if the provider said when its window began.
    const since = new Date(trusted ? b!.provider_reset!.getTime() - 31 * DAY : o.now.getTime() - 31 * DAY);
    const [u] = await tx<
      { used: number }[]
    >`select coalesce(sum(cost),0)::int as used from desk.quota_ledger where provider = ${o.provider} and status <> 'refunded' and at > ${since}`;
    const cap = Math.min(o.cap, b!.provider_limit ?? o.cap),
      held = o.purpose === "investigation" ? (o.reserveForScans ?? 0) : 0;
    if (u!.used + o.cost + held > cap) return null;
    if (trusted && b!.provider_remaining !== null && o.cost + held > b!.provider_remaining) return null;
    const [r] = await tx<
      { id: string }[]
    >`insert into desk.quota_ledger (provider, at, cost, purpose, status) values (${o.provider}, ${o.now}, ${o.cost}, ${o.purpose}, 'reserved') returning id`;
    if (trusted && b!.provider_remaining !== null)
      await tx`update desk.quota_buckets set provider_remaining = provider_remaining - ${o.cost} where provider = ${o.provider}`;
    return { id: r!.id, provider: o.provider };
  });
}
/** Failures stay counted: a retry may already have been charged upstream. */
export async function settle(sql: Db, r: Reservation, headers?: Record<string, string>) {
  await sql`update desk.quota_ledger set status = 'spent' where id = ${r.id}`;
  const n = (k: string) => (headers?.[k] !== undefined && /^\d+$/.test(headers[k]!) ? Number(headers[k]) : null),
    reset = Date.parse(headers?.["x-ratelimit-reset-monthly"] ?? "");
  if (headers)
    await sql`update desk.quota_buckets set provider_limit = coalesce(${n("x-ratelimit-limit-monthly")}, provider_limit), provider_remaining = coalesce(${n("x-ratelimit-remaining-monthly")}, provider_remaining),
    provider_reset = coalesce(${Number.isNaN(reset) ? null : new Date(reset)}, provider_reset) where provider = ${r.provider}`;
}
/** Two networks, two scans a day, for the rest of the window. */
export const scansRemaining = (now: Date, windowEnd: Date) => Math.max(0, Math.ceil((windowEnd.getTime() - now.getTime()) / DAY)) * 4;

/** Short sliding window for per-second and per-minute limits inside one process. */
export class Throttle {
  private at: number[] = [];
  constructor(
    private max: number,
    private windowMs: number,
    private clock = () => Date.now(),
    private sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {}
  async take() {
    for (;;) {
      const now = this.clock();
      this.at = this.at.filter((t) => now - t < this.windowMs);
      if (this.at.length < this.max) {
        this.at.push(now);
        return;
      }
      await this.sleep(this.windowMs - (now - this.at[0]!) + 1);
    }
  }
}
