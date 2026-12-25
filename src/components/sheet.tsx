"use client";
import Link from "next/link";
import { useActionState, useEffect, useMemo, useState, type ReactNode } from "react";
import { watch, type Result } from "@/server/actions";
import { big, pct, usd } from "./format";
export interface StockRow {
  symbol: string;
  name: string;
  /** Set when this app follows the company, so it has a page and can be watched. */
  id: string | null;
  pinned: boolean;
  price: number;
  change: number | null;
  trend: number[];
  week: number | null;
  month: number | null;
  thin: boolean;
  grade: string | null;
  points: number | null;
  cap: number | null;
  talk: number | null;
  volume: number | null;
  low: number | null;
}
export interface FundRow {
  symbol: string;
  name: string;
  issuer: string;
  kind: string;
  follows: string;
  price: number;
  change: number | null;
  size: number | null;
  fee: number | null;
  upside: number | null;
  score: number | null;
  covered: number | null;
  volume: number | null;
  holdings: number | null;
}
interface Column<T> {
  key: string;
  label: string;
  /** What the column means, for a pointer resting on its name. */
  hint: string;
  value?: (r: T) => number | string | null;
  cell: (r: T) => ReactNode;
  text?: boolean;
  /** Hidden until chosen. */
  extra?: boolean;
}
const NONE = <span className="text-soft">–</span>;
const tint = (x: number) => (x > 0 ? "text-good" : x < 0 ? "text-bad" : "text-soft");
const Move = ({ x, n = 2 }: { x: number | null; n?: number }) => (x === null ? NONE : <strong className={`font-semibold ${tint(x)}`}>{pct(x, n)}</strong>);
/** The bands the service itself uses. */
export function feelingOf(x: number): { word: string; tone: string } {
  const a = Math.abs(x),
    side = x > 0 ? "bullish" : "bearish";
  if (a < 5) return { word: "Neutral", tone: "text-soft" };
  return { word: a < 13 ? `Slightly ${side}` : a < 23 ? side[0]!.toUpperCase() + side.slice(1) : `Strongly ${side}`, tone: x > 0 ? "text-good" : "text-bad" };
}
const Score = ({ x, thin }: { x: number | null; thin?: boolean }) => {
  if (x === null) return NONE;
  const f = feelingOf(x);
  return (
    <span className="block whitespace-nowrap">
      <strong className={`font-semibold ${f.tone}`}>{f.word}</strong>
      <span className="block text-xs text-soft">
        {x > 0 ? "+" : x < 0 ? "−" : ""}
        {Math.abs(x).toFixed(1)}
        {thin ? ", few posts" : ""}
      </span>
    </span>
  );
};
const Line = ({ points }: { points: number[] }) => {
  if (points.length < 2) return NONE;
  const low = Math.min(...points),
    high = Math.max(...points),
    rose = points.at(-1)! >= points[0]!;
  return (
    <svg viewBox="0 0 80 28" className="h-7 w-20" role="img" aria-label={`${rose ? "Rose" : "Fell"} ${pct(points.at(-1)! / points[0]! - 1)} in a month`}>
      <polyline
        points={points.map((p, i) => `${((i / (points.length - 1)) * 78 + 1).toFixed(1)},${(25 - ((p - low) / (high - low || 1)) * 22).toFixed(1)}`).join(" ")}
        fill="none"
        stroke={rose ? "var(--up)" : "var(--down)"}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
};
function Pin({ r }: { r: StockRow }) {
  const [, run, busy] = useActionState(watch, {} as Result);
  return (
    <form action={run} className="shrink-0">
      <input type="hidden" name="instrument" value={r.id!} />
      <input type="hidden" name="on" value={r.pinned ? "0" : "1"} />
      <button
        disabled={busy}
        aria-label={r.pinned ? `Stop watching ${r.symbol}` : `Watch ${r.symbol}`}
        title={r.pinned ? "Stop watching" : "Watch"}
        className={`flex size-6 items-center justify-center rounded-full border text-sm leading-none disabled:opacity-50 ${r.pinned ? "border-good bg-good-wash text-good" : "text-soft hover:bg-raised hover:text-ink"}`}
      >
        {r.pinned ? "✓" : "+"}
      </button>
    </form>
  );
}
const Name = ({ symbol, name, href }: { symbol: string; name: string; href: string | null }) => {
  const inside = (
    <>
      <span className="block font-semibold">{symbol}</span>
      <span className="block max-w-28 truncate text-xs text-soft sm:max-w-44">{name}</span>
    </>
  );
  return href ? (
    <Link href={href} prefetch={false} className="min-w-0 hover:underline">
      {inside}
    </Link>
  ) : (
    <span className="min-w-0">{inside}</span>
  );
};
const STEP = 50;
/** A table to sort, filter and shape. Only the visible part is drawn, because five hundred small charts are slow on a phone. */
function Sheet<T extends { symbol: string; name: string }>({
  rows,
  columns,
  first,
  start,
  store,
  what,
  label,
}: {
  rows: T[];
  columns: Column<T>[];
  first: (r: T) => ReactNode;
  start: string;
  store: string;
  what: string;
  label: string;
}) {
  const [find, setFind] = useState(""),
    [by, setBy] = useState<{ key: string; up: boolean }>({ key: start, up: false }),
    [off, setOff] = useState<string[]>(() => columns.filter((c) => c.extra).map((c) => c.key)),
    [shown, setShown] = useState(STEP);
  useEffect(() => {
    // Read after the first paint, because the server cannot know the choice.
    const t = setTimeout(() => {
      try {
        const kept: unknown = JSON.parse(localStorage.getItem(store) ?? "null");
        if (Array.isArray(kept)) setOff(kept.filter((x): x is string => typeof x === "string"));
      } catch {}
    });
    return () => clearTimeout(t);
  }, [store]);
  const list = useMemo(() => {
    const q = find.trim().toLowerCase(),
      col = columns.find((c) => c.key === by.key),
      get = (r: T) => (by.key === "symbol" ? r.symbol : (col?.value?.(r) ?? null));
    return rows
      .filter((r) => !q || r.symbol.toLowerCase().startsWith(q) || r.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const x = get(a),
          y = get(b);
        // A missing number is never the best or the worst, so it always goes last.
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
        const d = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
        return by.up ? d : -d;
      });
  }, [rows, columns, find, by]);
  const seen = columns.filter((c) => !off.includes(c.key)),
    sort = (key: string, text?: boolean) => {
      setBy(by.key === key ? { key, up: !by.up } : { key, up: !!text });
      setShown(STEP);
    },
    toggle = (key: string) => {
      const next = off.includes(key) ? off.filter((k) => k !== key) : [...off, key];
      setOff(next);
      try {
        localStorage.setItem(store, JSON.stringify(next));
      } catch {}
    };
  const head = (key: string, text: string, hint: string, sortable: boolean, words?: boolean) => (
    <th
      key={key}
      scope="col"
      aria-sort={by.key === key ? (by.up ? "ascending" : "descending") : undefined}
      className={`border-b-2 px-3 py-2.5 text-left align-bottom ${by.key === key ? "border-b-ink text-ink" : "text-soft"} ${key === "symbol" ? "sticky left-0 z-10 bg-raised pl-4" : ""}`}
    >
      {sortable ? (
        <button type="button" title={hint} onClick={() => sort(key, words)} className="flex items-end gap-1 text-left font-semibold hover:text-ink">
          {text}
          <span aria-hidden="true" className={by.key === key ? "" : "opacity-0"}>
            {by.up ? "▲" : "▼"}
          </span>
        </button>
      ) : (
        <span title={hint} className="font-semibold">
          {text}
        </span>
      )}
    </th>
  );
  return (
    <section aria-label={label} className="min-w-0 overflow-hidden rounded-xl border border-rule bg-canvas">
      <div className="flex flex-wrap items-center gap-3 bg-raised p-3">
        <input
          type="search"
          value={find}
          onChange={(e) => {
            setFind(e.target.value);
            setShown(STEP);
          }}
          placeholder={`Filter by ticker or ${what}`}
          aria-label={`Filter by ticker or ${what}`}
          className="field w-full sm:w-72"
        />
        <p role="status" className="text-sm text-soft">
          {list.length} of {rows.length}
        </p>
        <details className="group w-full sm:ml-auto sm:w-auto">
          <summary className="btn list-none [&::-webkit-details-marker]:hidden">Columns</summary>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
            {columns.map((c) => (
              <label key={c.key} className="flex min-h-6 items-center gap-1.5">
                <input type="checkbox" checked={!off.includes(c.key)} onChange={() => toggle(c.key)} />
                {c.label}
              </label>
            ))}
          </div>
        </details>
      </div>
      <div className="scroll relative" tabIndex={0} role="region" aria-label={`${label}, table`}>
        <table className="w-full text-sm">
          <thead className="bg-raised text-xs">
            <tr>
              {head("symbol", what === "fund" ? "ETF" : "Stock", "Sort by ticker", true, true)}
              {seen.map((c) => head(c.key, c.label, c.hint, !!c.value, c.text))}
            </tr>
          </thead>
          <tbody>
            {list.slice(0, shown).map((r) => (
              <tr key={r.symbol} className="group border-b last:border-b-0 hover:bg-raised">
                <th scope="row" className="sticky left-0 z-10 bg-canvas py-3 pr-3 pl-4 text-left font-normal group-hover:bg-raised">
                  {first(r)}
                </th>
                {seen.map((c) => (
                  <td key={c.key} className="px-3 py-3 whitespace-nowrap">
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.length === 0 && <p className="p-4 text-sm text-soft">Nothing here matches “{find}”.</p>}
      {list.length > shown && (
        <p className="border-t p-3 text-center">
          <button type="button" className="btn" onClick={() => setShown(shown + STEP)}>
            Show {Math.min(STEP, list.length - shown)} more
          </button>
        </p>
      )}
    </section>
  );
}
const dollars = (x: number | null) => (x === null ? NONE : <span className="font-medium">${big(x)}</span>),
  count = (x: number | null) => (x === null ? NONE : big(x));
const STOCKS: Column<StockRow>[] = [
  { key: "price", label: "Price", hint: "One share", value: (r) => r.price, cell: (r) => <span className="font-medium">{usd(r.price)}</span> },
  { key: "change", label: "Change", hint: "Against the close before", value: (r) => r.change, cell: (r) => <Move x={r.change} /> },
  {
    key: "trend",
    label: "Trend",
    hint: "The price over about a month",
    value: (r) => (r.trend.length > 1 ? r.trend.at(-1)! / r.trend[0]! - 1 : null),
    cell: (r) => <Line points={r.trend} />,
  },
  { key: "week", label: "Mood 7 days", hint: "How people write about it, this week", value: (r) => r.week, cell: (r) => <Score x={r.week} thin={r.thin} /> },
  { key: "month", label: "Mood 1 month", hint: "How people write about it, this month", value: (r) => r.month, cell: (r) => <Score x={r.month} /> },
  {
    key: "grade",
    label: "Rating",
    hint: "SentiSense's own grade, A is best",
    value: (r) => r.points,
    cell: (r) =>
      r.grade ? (
        <span className="flex items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded bg-ink text-xs font-bold text-canvas">{r.grade}</span>
          {r.points !== null && <span className="text-xs text-soft">{r.points}</span>}
        </span>
      ) : (
        NONE
      ),
  },
  { key: "cap", label: "Market cap", hint: "What the whole company is worth", value: (r) => r.cap, cell: (r) => dollars(r.cap) },
  {
    key: "talk",
    label: "Share of talk",
    hint: "Its part of all posts and articles counted",
    value: (r) => r.talk,
    cell: (r) => (r.talk === null ? NONE : `${(r.talk * 100).toFixed(r.talk < 0.001 ? 3 : 2)}%`),
  },
  { key: "volume", label: "Volume", hint: "Shares traded that day", value: (r) => r.volume, cell: (r) => count(r.volume) },
  {
    key: "low",
    label: "Above 1-year low",
    hint: "Distance from the lowest price of the last year",
    value: (r) => r.low,
    cell: (r) => <Move x={r.low} n={1} />,
  },
];
const FUNDS: Column<FundRow>[] = [
  { key: "issuer", label: "Issuer", hint: "The firm that runs it", value: (r) => r.issuer || null, cell: (r) => r.issuer || NONE, text: true },
  { key: "kind", label: "Asset class", hint: "What is inside", value: (r) => r.kind || null, cell: (r) => r.kind || NONE, text: true },
  { key: "price", label: "Price", hint: "One share of the fund", value: (r) => r.price, cell: (r) => <span className="font-medium">{usd(r.price)}</span> },
  { key: "change", label: "Change", hint: "Against the close before", value: (r) => r.change, cell: (r) => <Move x={r.change} /> },
  { key: "size", label: "AUM", hint: "All the money inside", value: (r) => r.size, cell: (r) => dollars(r.size) },
  {
    key: "fee",
    label: "Expense",
    hint: "Yearly cost, taken out of the price",
    value: (r) => r.fee,
    cell: (r) => (r.fee === null ? NONE : `${(r.fee * 100).toFixed(2)}%`),
  },
  {
    key: "upside",
    label: "Analyst upside",
    hint: "Analysts' price targets for the companies inside",
    value: (r) => r.upside,
    cell: (r) => <Move x={r.upside} n={1} />,
  },
  { key: "score", label: "Mood", hint: "How people write about the companies inside, 7 days", value: (r) => r.score, cell: (r) => <Score x={r.score} /> },
  {
    key: "covered",
    label: "Coverage",
    hint: "How much of the fund the mood is known for",
    value: (r) => r.covered,
    cell: (r) => (r.covered === null ? NONE : `${Math.round(r.covered * 100)}%`),
  },
  { key: "volume", label: "Volume", hint: "Shares traded that day", value: (r) => r.volume, cell: (r) => count(r.volume) },
  { key: "holdings", label: "Holdings", hint: "How many things are inside", value: (r) => r.holdings, cell: (r) => count(r.holdings), extra: true },
  {
    key: "follows",
    label: "Follows",
    hint: "The list it copies",
    value: (r) => r.follows || null,
    cell: (r) => <span className="block max-w-64 truncate">{r.follows || NONE}</span>,
    text: true,
    extra: true,
  },
];
export const StockTable = ({ rows }: { rows: StockRow[] }) => (
  <Sheet
    rows={rows}
    columns={STOCKS}
    start="talk"
    store="stock-columns"
    what="company"
    label="Stocks"
    first={(r) => (
      <div className="flex items-center gap-2.5">
        {r.id ? <Pin r={r} /> : <span className="size-6 shrink-0" />}
        <Name symbol={r.symbol} name={r.name} href={r.id ? `/talk/${encodeURIComponent(r.symbol)}` : null} />
      </div>
    )}
  />
);
export const FundTable = ({ rows }: { rows: FundRow[] }) => (
  <Sheet
    rows={rows}
    columns={FUNDS}
    start="size"
    store="fund-columns"
    what="fund"
    label="ETFs"
    first={(r) => <Name symbol={r.symbol} name={r.name} href={null} />}
  />
);
