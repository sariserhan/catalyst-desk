import Link from "next/link";
import { heatmap, shade, type Tile } from "@/domain/market";
import { moodFrom } from "@/domain/talk";
import type { TopStory } from "@/providers/sentisense";
import type { FundNow, Known, Moved, News } from "@/server/market";
import type { Story } from "@/server/talk";
import { ago, pct, usd } from "./format";
import { MoodTag, Reason } from "./talk";
import { Out, Tag } from "./ui";
const FILL: Record<ReturnType<typeof shade>, string> = {
  [-3]: "var(--fall3)",
  [-2]: "var(--fall2)",
  [-1]: "var(--fall1)",
  0: "var(--still)",
  1: "var(--rise1)",
  2: "var(--rise2)",
  3: "var(--rise3)",
};
/** Always signed, so the direction never depends on color. */
export const Change = ({ value, n = 1 }: { value: number; n?: number }) => (
  <span className={`font-medium whitespace-nowrap ${value > 0 ? "text-good" : value < 0 ? "text-bad" : "text-soft"}`}>{pct(value, n)}</span>
);
export const Company = ({ symbol, name }: { symbol: string; name?: string }) => (
  <Link href={`/talk/${encodeURIComponent(symbol)}`} prefetch={false} className="block min-w-0 truncate hover:underline">
    <span className="font-semibold">{symbol}</span> {name && <span className="text-sm text-soft">{name}</span>}
  </Link>
);
/** A symbol is only a link when this app follows the company, because only then is there a page. */
export const Named = ({ symbol, company, plain }: { symbol: string; company: Known; plain?: string }) =>
  company.has(symbol) ? (
    <Company symbol={symbol} name={company.get(symbol)!.name} />
  ) : (
    <span className="block min-w-0 truncate">
      <span className="font-semibold">{symbol}</span> <span className="text-sm text-soft">{plain}</span>
    </span>
  );
export const Symbols = ({ list, company }: { list: string[]; company: Known }) =>
  list.map((x) =>
    company.has(x) ? (
      <Link key={x} href={`/talk/${encodeURIComponent(x)}`} prefetch={false} className="link font-medium text-ink">
        {x}
      </Link>
    ) : (
      <span key={x} className="font-medium">
        {x}
      </span>
    ),
  );
export const More = ({ href, children }: { href: string; children: string }) => (
  <p className="mt-4 border-t pt-3 text-sm">
    <Link className="link font-medium" href={href}>
      {children}
    </Link>
  </p>
);
const Draw = ({ tiles, w, h, strip, text, className }: { tiles: Tile[]; w: number; h: number; strip: number; text: number; className: string }) => {
  const plot = heatmap(tiles, w, h, strip);
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      role="group"
      aria-label="Map of the largest companies by industry. The same numbers are in the table below."
      className={`w-full ${className}`}
    >
      {plot.groups.map((g) =>
        g.w > g.item.name.length * text * 0.58 + 6 ? (
          <text key={g.item.name} x={g.x + 3} y={g.y + strip - 6} fontSize={text} fill="var(--soft)">
            {g.item.name}
            {g.w > (g.item.name.length + 7) * text * 0.6 + 6 ? ` ${pct(g.change)}` : ""}
          </text>
        ) : null,
      )}
      {plot.tiles.map((t) => {
        const size = Math.max(text, Math.min(text * 1.7, t.w / 5, t.h / 3)),
          fits = t.w > t.item.symbol.length * size * 0.68 + 4 && t.h > size + 4,
          two = fits && t.h > size * 2.3 + 4 && t.w > size * 0.9 * 3.4;
        return (
          <Link
            key={t.item.symbol}
            href={`/talk/${encodeURIComponent(t.item.symbol)}`}
            prefetch={false}
            tabIndex={-1}
            aria-label={`${t.item.name}: ${pct(t.item.change)}`}
            className="hover:opacity-75"
          >
            <title>{`${t.item.name} (${t.item.symbol})\n${pct(t.item.change, 2)}, ${usd(t.item.price)}\n${t.item.group}`}</title>
            <rect x={t.x + 1} y={t.y + 1} width={Math.max(0, t.w - 2)} height={Math.max(0, t.h - 2)} rx="2" fill={FILL[shade(t.item.change)]} />
            {fits && (
              <text
                x={t.x + t.w / 2}
                y={t.y + t.h / 2 + (two ? -size * 0.12 : size * 0.35)}
                textAnchor="middle"
                fontSize={size}
                fontWeight="600"
                fill="var(--ink)"
              >
                {t.item.symbol}
              </text>
            )}
            {two && (
              <text x={t.x + t.w / 2} y={t.y + t.h / 2 + size * 0.95} textAnchor="middle" fontSize={size * 0.88} fill="var(--ink)">
                {pct(t.item.change)}
              </text>
            )}
          </Link>
        );
      })}
    </svg>
  );
};
/** Drawn twice, because a map scaled down to a phone has text nobody can read. Only one is ever shown. */
export function Heatmap({ tiles }: { tiles: Tile[] }) {
  return (
    <div>
      <Draw tiles={tiles} w={1000} h={600} strip={24} text={14} className="hidden sm:block" />
      <Draw tiles={tiles} w={360} h={560} strip={18} text={10.5} className="block sm:hidden" />
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-soft">
        <span className="flex items-center gap-1.5">
          Fell 2% or more
          <svg viewBox="0 0 112 12" className="h-3 w-28" aria-hidden="true">
            {([-3, -2, -1, 0, 1, 2, 3] as const).map((s, i) => (
              <rect key={s} x={i * 16} width="15" height="12" rx="2" fill={FILL[s]} />
            ))}
          </svg>
          Rose 2% or more
        </span>
        <span>A bigger box is a more valuable company</span>
      </div>
      <details className="mt-3 text-sm">
        <summary>Show as a table</summary>
        <div className="scroll mt-2 max-h-96 overflow-y-auto" tabIndex={0} role="region" aria-label="The largest companies">
          <table className="table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Industry</th>
                <th>Price</th>
                <th>Day</th>
              </tr>
            </thead>
            <tbody>
              {tiles.map((t) => (
                <tr key={t.symbol}>
                  <td>
                    <Company symbol={t.symbol} name={t.name} />
                  </td>
                  <td>{t.group}</td>
                  <td>{usd(t.price)}</td>
                  <td>
                    <Change value={t.change} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
/** How many rose against how many fell, as one bar with both numbers written out. */
export function UpDown({ up, down, of }: { up: number; down: number; of: string }) {
  const all = up + down || 1;
  return (
    <div>
      <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="block h-2 w-full overflow-hidden rounded" aria-hidden="true">
        <rect width={Math.max(0, (up / all) * 100 - 0.4)} height="6" fill="var(--up)" />
        <rect x={(up / all) * 100 + 0.4} width={Math.max(0, (down / all) * 100 - 0.4)} height="6" fill="var(--down)" />
      </svg>
      <p className="mt-1.5 text-sm">
        <span className="font-medium text-good">{up} rose</span>, <span className="font-medium text-bad">{down} fell</span>{" "}
        <span className="text-soft">{of}</span>
      </p>
    </div>
  );
}
/** A bar from the middle: right for a rise, left for a fall. All bars in one list share a scale. */
const Swing = ({ value, most }: { value: number; most: number }) => {
  const w = Math.min(1, Math.abs(value) / most) * 48;
  return (
    <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="h-2.5 w-full" aria-hidden="true">
      <rect x={value >= 0 ? 50 : 50 - w} y="1.5" width={w} height="7" fill={value >= 0 ? "var(--up)" : "var(--down)"} />
      <rect x="49.6" width="0.8" height="10" fill="var(--soft)" />
    </svg>
  );
};
export function Funds({ list, about }: { list: FundNow[]; about?: boolean }) {
  const most = Math.max(0.01, ...list.map((f) => Math.abs(f.change)));
  return (
    <ul className="divide-y divide-rule">
      {list.map((f) => (
        <li key={f.symbol} className="py-2.5">
          <div className="grid grid-cols-[minmax(0,1fr)_4.5rem_4rem] items-center gap-3 sm:grid-cols-[minmax(0,1fr)_5.5rem_4.5rem]">
            <span className="truncate">
              <span className="font-medium">{f.name}</span> <span className="text-xs text-soft">{f.symbol}</span>
            </span>
            <Swing value={f.change} most={most} />
            <span className="text-right">
              <Change value={f.change} />
            </span>
          </div>
          {about && (
            <p className="mt-0.5 text-sm text-soft">
              {f.about} One share: {usd(f.price)}.
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
/** One line for a day's move, with this app's own answer to why. */
export const MoveList = ({ list, busy }: { list: Moved[]; busy?: boolean }) => (
  <ul className="divide-y divide-rule">
    {list.map((m) => (
      <li key={m.symbol} className="py-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <Company symbol={m.symbol} name={m.name} />
          <span className="whitespace-nowrap">
            {busy && <strong className="mr-3 font-semibold">{m.busy!.toFixed(1)}×</strong>}
            <Change value={m.change} />
          </span>
        </div>
        <div className="mt-1">
          <Reason story={m.story} short />
        </div>
      </li>
    ))}
  </ul>
);
export function StoryList({ list, company, now, check }: { list: TopStory[]; company: Known; now: Date; check?: boolean }) {
  return (
    <ul className="divide-y divide-rule">
      {list.map((s) => {
        const found = check ? s.symbols.map((x) => company.get(x)?.story).find((x): x is Story => !!x) : null;
        return (
          <li key={s.title} className={check ? "grid gap-x-6 gap-y-2 py-3 lg:grid-cols-[3fr_2fr]" : "py-2.5"}>
            <div className="min-w-0">
              <p>{s.title}</p>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
                {s.kind && <span>{s.kind}</span>}
                {s.tone === null ? null : <MoodTag mood={moodFrom(s.tone)} />}
                <Symbols list={s.symbols} company={company} />
                <span>
                  {s.size} report{s.size === 1 ? "" : "s"}, {ago(s.at, now)}
                </span>
              </p>
            </div>
            {check && (
              <div className="min-w-0 text-sm">
                {found ? (
                  <Reason story={found} short />
                ) : (
                  <p className="text-soft">{s.symbols.length ? "This app has nothing of its own on this yet." : "No single company."}</p>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
export const NewsList = ({ list, now }: { list: News[]; now: Date }) => (
  <ul className="divide-y divide-rule">
    {list.map((n, i) => (
      <li key={i} className="py-3">
        <p className="break-words">
          <Out href={n.url}>{n.title}</Out>
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
          {n.symbols.map((x) => (
            <Link key={x} href={`/talk/${encodeURIComponent(x)}`} prefetch={false} className="link font-medium text-ink">
              {x}
            </Link>
          ))}
          <span>
            {n.source}, {ago(n.at, now)}
          </span>
          {n.story && (
            <Link href={`/event/${n.story.id}`} prefetch={false} aria-label={`What this app found about ${n.symbols[0]}`}>
              <Tag tone={n.story.stage === "confirmed" ? "good" : "open"}>
                {n.story.stage === "confirmed" ? "Company has confirmed news" : "Company has unproven news"}
              </Tag>
            </Link>
          )}
        </p>
      </li>
    ))}
  </ul>
);
/** Every new section starts the same way: a question, and one sentence on what the answer is good for. */
export const Top = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div>
    <h1>{title}</h1>
    <p className="mt-1 max-w-prose text-soft">{children}</p>
  </div>
);
export const Waiting = ({ when }: { when: string }) => (
  <p className="max-w-prose text-sm text-soft">
    Nothing has been read yet. {when}{" "}
    <Link className="link" href="/settings">
      See the sources
    </Link>
  </p>
);
/** One measure over time. The scale starts at the lowest value, so the numbers beside it matter more than the slope. */
export function Trend({ points, unit, label }: { points: { at: string; value: number }[]; unit: string; label: string }) {
  if (points.length < 2) return null;
  const values = points.map((p) => p.value),
    low = Math.min(...values),
    high = Math.max(...values),
    x = (i: number) => (i / (points.length - 1)) * 600,
    y = (v: number) => 132 - ((v - low) / (high - low || 1)) * 120,
    show = (v: number) => `${v.toFixed(unit === "%" && high < 20 ? 2 : 1)}${unit}`;
  return (
    <figure>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
        <div className="flex flex-col justify-between text-xs text-soft" aria-hidden="true">
          <span>{show(high)}</span>
          <span>{show(low)}</span>
        </div>
        <svg viewBox="0 0 600 144" preserveAspectRatio="none" role="img" aria-label={label} className="block h-36 w-full border-y border-rule">
          <polyline
            points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")}
            fill="none"
            stroke="var(--s1)"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
          {points.map((p, i) => (
            <g key={p.at} className="group">
              <title>{`${p.at}: ${show(p.value)}`}</title>
              <rect x={x(i) - 300 / points.length} width={600 / points.length} height="144" fill="transparent" />
              <line x1={x(i)} x2={x(i)} y1="0" y2="144" stroke="var(--soft)" vectorEffect="non-scaling-stroke" className="opacity-0 group-hover:opacity-100" />
            </g>
          ))}
        </svg>
        <span />
        <figcaption className="mt-1 flex justify-between text-xs text-soft">
          <span>{points[0]!.at}</span>
          <span>{points.at(-1)!.at}</span>
        </figcaption>
      </div>
      <details className="mt-2 text-sm">
        <summary>Show as a table</summary>
        <div className="scroll mt-2 max-h-72 overflow-y-auto" tabIndex={0} role="region" aria-label={label}>
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {points.toReversed().map((p) => (
                <tr key={p.at}>
                  <td>{p.at}</td>
                  <td>{show(p.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
