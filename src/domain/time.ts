export const ET = "America/New_York";
export interface Session {
  date: string;
  openAt: Date;
  closeAt: Date;
  earlyClose: boolean;
}

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: ET,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
function fields(at: Date) {
  const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, h: +p.hour!, m: +p.minute!, s: +p.second! };
}
export const etDate = (at: Date) => fields(at).date;

/** Converts an Eastern wall-clock time to an instant, correct on both sides of DST. */
export function etInstant(date: string, hour: number, minute = 0, second = 0): Date {
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  const wanted = Date.UTC(y, mo - 1, d, hour, minute, second);
  let guess = wanted + 5 * 3600_000;
  for (let i = 0; i < 3; i++) {
    const f = fields(new Date(guess));
    const [fy, fm, fd] = f.date.split("-").map(Number) as [number, number, number];
    guess += wanted - Date.UTC(fy, fm - 1, fd, f.h, f.m, f.s);
  }
  return new Date(guess);
}
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const dow = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const pad = (n: number) => String(n).padStart(2, "0");
const nth = (y: number, m: number, weekday: number, n: number) => {
  const first = dow(`${y}-${pad(m)}-01`);
  return `${y}-${pad(m)}-${pad(1 + ((weekday - first + 7) % 7) + (n - 1) * 7)}`;
};
function easter(y: number): string {
  const a = y % 19,
    b = Math.floor(y / 100),
    c = y % 100,
    d = Math.floor(b / 4),
    e = b % 4;
  const f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4),
    k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return `${y}-${pad(month)}-${pad(((h + l - 7 * m + 114) % 31) + 1)}`;
}
export function holidays(y: number): Set<string> {
  const observed = (date: string) => (dow(date) === 6 ? addDays(date, -1) : dow(date) === 0 ? addDays(date, 1) : date);
  const lastMonday = nth(y, 5, 1, 5).startsWith(`${y}-05`) && +nth(y, 5, 1, 5).slice(8) <= 31 ? nth(y, 5, 1, 5) : nth(y, 5, 1, 4);
  const out = [
    nth(y, 1, 1, 3),
    nth(y, 2, 1, 3),
    addDays(easter(y), -2),
    lastMonday,
    observed(`${y}-06-19`),
    observed(`${y}-07-04`),
    nth(y, 9, 1, 1),
    nth(y, 11, 4, 4),
    observed(`${y}-12-25`),
  ];
  // A Saturday New Year's Day is not observed on the preceding Friday.
  if (dow(`${y}-01-01`) !== 6) out.push(observed(`${y}-01-01`));
  return new Set(out);
}
/** Rule-based NYSE calendar. An exchange-supplied calendar replaces it when connected. */
export function sessionFor(date: string): Session | null {
  const y = +date.slice(0, 4),
    w = dow(date),
    closed = holidays(y);
  if (w === 0 || w === 6 || closed.has(date)) return null;
  const early = date === addDays(nth(y, 11, 4, 4), 1) || date === `${y}-12-24` || (date === `${y}-07-03` && dow(`${y}-07-04`) !== 6);
  return { date, openAt: etInstant(date, 9, 30), closeAt: etInstant(date, early ? 13 : 16), earlyClose: early };
}
export function sessionsBetween(from: string, to: string): Session[] {
  const out: Session[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const s = sessionFor(d);
    if (s) out.push(s);
  }
  return out;
}
export type MarketPhase = "open" | "closed" | "unknown";
export function marketState(now: Date, sessions: Session[]) {
  if (!sessions.length || now < sessions[0]!.openAt || now > sessions.at(-1)!.closeAt)
    return { phase: "unknown" as MarketPhase, session: null, next: null, previous: null };
  const session = sessions.find((s) => now >= s.openAt && now < s.closeAt) ?? null;
  return {
    phase: (session ? "open" : "closed") as MarketPhase,
    session,
    next: sessions.find((s) => s.openAt > now) ?? null,
    previous: sessions.filter((s) => s.closeAt <= now).at(-1) ?? null,
  };
}
export const minutes = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;
/** Session n counts the starting session as one. */
export const nthSession = (start: string, n: number, sessions: Session[]) => sessions.filter((s) => s.date >= start)[n - 1] ?? null;
/** Adds trading minutes, skipping closed periods. */
export function addTradingMinutes(from: Date, mins: number, sessions: Session[]): Date | null {
  let left = mins;
  for (const s of sessions) {
    if (s.closeAt <= from) continue;
    const start = s.openAt > from ? s.openAt : from;
    const room = minutes(start, s.closeAt);
    if (left <= room) return new Date(start.getTime() + left * 60_000);
    left -= room;
  }
  return null;
}
/** The latest session whose closing prices have had half an hour to settle. */
export function settledSession(now: Date): string {
  for (let d = etDate(now); ; d = addDays(d, -1)) {
    const s = sessionFor(d);
    if (s && +s.closeAt + 30 * 60_000 <= +now) return d;
  }
}
