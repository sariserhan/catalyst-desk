import { sessionFor } from "./time";
export const EXAMPLE =
  "symbol,session_date,open,high,low,close,volume,feed,adjustment\nEXMPL,2026-09-14,50.10,51.20,49.80,50.90,1200000,sip,split\nEXMPL,2026-09-15,50.95,52.00,50.40,51.75,1350000,sip,split\n";
export interface CsvBar {
  symbol: string;
  session_date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  feed: string;
  adjustment: string;
}
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}
/** All or nothing: any error is reported by line and nothing is stored. */
export function validateBars(
  text: string,
  today: string,
): { rows: CsvBar[]; errors: string[]; warnings: string[]; symbols: string[]; from?: string; to?: string } {
  const [head, ...body] = parseCsv(text),
    want = EXAMPLE.split("\n")[0]!.split(","),
    errors: string[] = [],
    rows: CsvBar[] = [],
    seen = new Set<string>(),
    key = head?.map((h) => h.trim().toLowerCase()) ?? [];
  const missing = want.filter((w) => !key.includes(w));
  if (missing.length) return { rows, errors: [`Missing columns: ${missing.join(", ")}`], warnings: [], symbols: [] };
  if (body.length > 100_000) return { rows, errors: ["More than 100,000 rows"], warnings: [], symbols: [] };
  body.forEach((c, i) => {
    const g = (k: string) => (c[key.indexOf(k)] ?? "").trim(),
      bad = (m: string) => {
        if (errors.length < 50) errors.push(`Line ${i + 2}: ${m}`);
      },
      symbol = g("symbol").toUpperCase(),
      d = g("session_date");
    if (!/^[A-Z][A-Z.]{0,9}$/.test(symbol)) return bad("symbol is not valid");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return bad("date must be YYYY-MM-DD");
    if (d >= today) return bad("session is not complete");
    if (!sessionFor(d)) return bad(`${d} was not a trading session`);
    const n = (k: string) => (/^\d+(\.\d+)?$/.test(g(k)) ? Number(g(k)) : NaN),
      [open, high, low, close, volume] = [n("open"), n("high"), n("low"), n("close"), n("volume")] as [number, number, number, number, number];
    if (![open, high, low, close].every((x) => x > 0 && x < 1e7) || !Number.isInteger(volume)) return bad("prices must be positive and volume a whole number");
    if (high < Math.max(open, close) || low > Math.min(open, close)) return bad("high and low do not contain open and close");
    const feed = g("feed").toLowerCase(),
      adjustment = g("adjustment").toLowerCase();
    if (!["sip", "iex", "other"].includes(feed)) return bad("feed must be sip, iex or other");
    if (!["raw", "split", "all"].includes(adjustment)) return bad("adjustment must be raw, split or all");
    const id = `${symbol}|${d}`;
    if (seen.has(id)) return bad("duplicate symbol and date");
    seen.add(id);
    rows.push({ symbol, session_date: d, open, high, low, close, volume, feed, adjustment });
  });
  const warnings: string[] = [],
    by = Map.groupBy(rows, (r) => r.symbol);
  for (const [s, xs] of by) {
    if (new Set(xs.map((x) => `${x.feed}/${x.adjustment}`)).size > 1) errors.push(`${s}: mixes feeds or adjustments`);
    const ds = xs.map((x) => x.session_date).sort();
    let gaps = 0;
    for (let t = Date.parse(ds[0]!); t < Date.parse(ds.at(-1)!); t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (sessionFor(d) && !seen.has(`${s}|${d}`)) gaps++;
    }
    if (gaps) warnings.push(`${s}: ${gaps} missing sessions`);
  }
  const all = rows.map((r) => r.session_date).sort();
  return { rows, errors, warnings, symbols: [...by.keys()], from: all[0], to: all.at(-1) };
}
export const EVENTS_EXAMPLE =
  "issuer,headline,public_url,published_at,notes\nEXMPL,Example Corp awarded contract,https://example.com/news/1,2026-09-15T13:05:00-04:00,Found on the company site\nEXMPL,Example Corp sets investor day,https://example.com/news/2,2026-09-14,Date only: no time is assumed\n";
export interface CsvEvent {
  symbol: string;
  headline: string;
  url: string;
  publishedAt: Date | null;
  publishedDate: string | null;
  notes: string;
}
/** A timestamp needs its own offset. A bare date stays a date. */
export function validateEvents(text: string, now: Date): { rows: CsvEvent[]; errors: string[] } {
  const [head, ...body] = parseCsv(text),
    key = head?.map((h) => h.trim().toLowerCase()) ?? [],
    missing = ["issuer", "headline", "public_url", "published_at", "notes"].filter((w) => !key.includes(w)),
    errors: string[] = [],
    rows: CsvEvent[] = [];
  if (missing.length) return { rows, errors: [`Missing columns: ${missing.join(", ")}`] };
  if (body.length > 500) return { rows, errors: ["More than 500 rows"] };
  body.forEach((c, i) => {
    const g = (k: string) => (c[key.indexOf(k)] ?? "").trim(),
      bad = (m: string) => {
        if (errors.length < 50) errors.push(`Line ${i + 2}: ${m}`);
      },
      symbol = g("issuer").toUpperCase(),
      at = g("published_at"),
      headline = g("headline").slice(0, 300);
    let url: string;
    if (!/^[A-Z][A-Z.]{0,9}$/.test(symbol)) return bad("issuer must be a ticker");
    if (!headline) return bad("headline is empty");
    try {
      const u = new URL(g("public_url"));
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
      url = u.href;
    } catch {
      return bad("public_url must be a web address");
    }
    const day = /^\d{4}-\d{2}-\d{2}$/.test(at),
      stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(at),
      t = Date.parse(at);
    if ((!day && !stamp) || Number.isNaN(t)) return bad("published_at must be YYYY-MM-DD, or a time with its UTC offset");
    if (t > +now) return bad("published_at is in the future");
    rows.push({ symbol, headline, url, publishedAt: stamp ? new Date(t) : null, publishedDate: day ? at : null, notes: g("notes").slice(0, 1000) });
  });
  return { rows, errors };
}
/** A leading formula character is neutralized so a spreadsheet shows it as text. Plain numbers stay numbers. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const keys = Object.keys(rows[0]!);
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[\s]*[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [keys.join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\r\n") + "\r\n";
}
