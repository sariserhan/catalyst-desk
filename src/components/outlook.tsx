"use client";
import { useEffect, useId, useRef, useState } from "react";
import type { Candle, Guess, Outlook } from "@/domain/outlook";
import { pct, plainDay, shortDay, usd } from "./format";
import { ticks } from "./charts";
const W = 760,
  H = 380,
  L = 8,
  R = 108,
  TOP = 44,
  B = 34,
  KEY = "chart-style";
type Style = "candles" | "line";
/** Real days, then a guess in another colour inside the range the stock usually stays in. */
export function OutlookChart({ symbol, past, o, g, news }: { symbol: string; past: Candle[]; o: Outlook | null; g: Guess | null; news?: string | null }) {
  const [at, setAt] = useState<number | null>(null),
    [style, setStyle] = useState<Style>("candles"),
    ref = useRef<SVGSVGElement>(null),
    id = useId();
  useEffect(() => {
    queueMicrotask(() => {
      try {
        if (localStorage.getItem(KEY) === "line") setStyle("line");
      } catch {}
    });
  }, []);
  const choose = (s: Style) => {
    setStyle(s);
    try {
      localStorage.setItem(KEY, s);
    } catch {}
  };
  const steps = o?.steps ?? [],
    drawn = g?.days ?? [],
    now = past.length - 1,
    total = now + Math.max(steps.length, drawn.length),
    end = steps.at(-1),
    last = past[now]!,
    final = drawn.at(-1),
    vs = [...past.flatMap((d) => [d.low, d.high]), ...drawn.flatMap((d) => [d.low, d.high]), ...(end ? [end.low80, end.high80] : [])],
    pad = (Math.max(...vs) - Math.min(...vs)) * 0.05 || 1,
    lo = Math.min(...vs) - pad,
    hi = Math.max(...vs) + pad,
    slot = (W - L - R) / (total + 1),
    // Half a slot at each edge keeps the first and last bars inside the plot.
    x = (i: number) => L + (i + 0.5) * slot,
    edge = L + (now + 1) * slot,
    body = Math.max(4, slot * 0.6),
    y = (v: number) => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - B),
    p = (i: number, v: number) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`,
    band = [p(now, last.close), ...steps.map((s, i) => p(now + 1 + i, s.high80)), ...steps.map((s, i) => p(now + 1 + i, s.low80)).reverse()].join(" "),
    move = (i: number) => setAt(Math.max(0, Math.min(total, i))),
    ahead = at !== null && at > now ? at - now - 1 : null,
    shown = at === null ? last : ahead === null ? past[at]! : (drawn[ahead] ?? null),
    range = ahead === null ? null : steps[ahead],
    before = at === null ? past[now - 1] : ahead === null ? past[at - 1] : ahead ? drawn[ahead - 1] : last,
    newsAt = news ? past.findIndex((d) => d.date >= news) : -1,
    digits = hi - lo < 5 ? 2 : 0,
    title = `${symbol}: the past month${total > now ? `, then a guess at the next ${total - now} trading days` : ""}`,
    candle = (d: Candle, i: number, real: boolean) => {
      const up = d.close >= d.open,
        top = y(Math.max(d.open, d.close)),
        color = real ? (up ? "var(--up)" : "var(--down)") : "var(--s1)";
      return (
        <g key={d.date} stroke={color} strokeWidth="1.75">
          <line x1={x(i)} x2={x(i)} y1={y(d.high)} y2={y(d.low)} />
          <rect
            x={x(i) - body / 2}
            y={top}
            width={body}
            height={Math.max(1.5, y(Math.min(d.open, d.close)) - top)}
            rx="1.5"
            fill={up ? "var(--canvas)" : color}
          />
        </g>
      );
    };
  return (
    <figure>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <figcaption className="text-sm font-medium">{title}</figcaption>
        <div role="group" aria-label="Chart style" className="flex rounded-md border p-0.5 text-sm">
          {(["candles", "line"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={style === s}
              onClick={() => choose(s)}
              className={`min-h-8 rounded px-3 ${style === s ? "bg-ink text-canvas" : "hover:bg-raised"}`}
            >
              {s === "candles" ? "Candles" : "Simple line"}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 min-h-20 text-sm sm:min-h-10" aria-live="off">
        {shown ? (
          <>
            <strong className="font-semibold">
              {ahead === null ? "" : "Guess for "}
              {plainDay(shown.date)}
            </strong>
            : opened {usd(shown.open)}, closed {usd(shown.close)}
            {before ? ` (${pct(shown.close / before.close - 1)} on the day)` : ""}
            <span className="text-soft">
              . Lowest {usd(shown.low)}, highest {usd(shown.high)}
              {range ? `. Usual range ${usd(range.low80)} to ${usd(range.high80)}` : ""}
            </span>
          </>
        ) : range ? (
          <>
            {plainDay(range.date)}: usual range {usd(range.low80)} to {usd(range.high80)}
          </>
        ) : null}
      </p>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={id}
        className="chart chart-wide mt-1 h-auto w-full touch-pan-y"
        tabIndex={0}
        onPointerMove={(e) => {
          const b = ref.current!.getBoundingClientRect();
          move(Math.floor((((e.clientX - b.left) / b.width) * W - L) / slot));
        }}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            move((at ?? now) + (e.key === "ArrowLeft" ? -1 : 1));
          }
        }}
      >
        <title
          id={id}
        >{`${title}. ${plainDay(last.date)}: opened ${usd(last.open)}, closed ${usd(last.close)}.${final ? ` The guess ends at ${usd(final.close)} on ${plainDay(final.date)}.` : ""}${end ? ` The usual range by then is ${usd(end.low80)} to ${usd(end.high80)}.` : ""} A table follows.`}</title>
        {total > now && <rect x={edge} y={TOP - 30} width={W - R - edge} height={H - B - TOP + 30} rx="4" fill="var(--raised)" />}
        {ticks(lo, hi).map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--rule)" />
            {Math.abs(y(v) - y(last.close)) > 14 && (
              <text x={W - R + 8} y={y(v) + 4} fontSize="12" fill="var(--soft)">
                ${v.toFixed(digits)}
              </text>
            )}
          </g>
        ))}
        {end && <polygon points={band} fill="var(--s1)" opacity="0.13" />}
        <line x1={L} x2={W - R} y1={y(last.close)} y2={y(last.close)} stroke="var(--soft)" strokeDasharray="2 4" />
        <text x={W - R + 8} y={y(last.close) + 4} fontSize="12" fontWeight="700" fill="var(--ink)">
          ${last.close.toFixed(last.close < 1000 ? 2 : 0)}
        </text>
        {newsAt >= 0 && (
          <g>
            <line x1={x(newsAt)} x2={x(newsAt)} y1={TOP - 12} y2={H - B} stroke="var(--open)" strokeDasharray="4 3" />
            <text x={x(newsAt) - 5} y={TOP - 16} textAnchor="end" fontSize="12" fill="var(--open)">
              News came out
            </text>
          </g>
        )}
        {style === "candles" ? (
          past.map((d, i) => candle(d, i, true))
        ) : (
          <polyline
            points={past.map((d, i) => p(i, d.close)).join(" ")}
            fill="none"
            stroke="var(--ink)"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        {final && (
          <>
            {style === "candles" && drawn.map((d, i) => candle(d, now + 1 + i, false))}
            {style === "line" && (
              <polyline
                points={[p(now, last.close), ...drawn.map((d, i) => p(now + 1 + i, d.close))].join(" ")}
                fill="none"
                stroke="var(--s1)"
                strokeWidth="2.5"
                strokeDasharray="6 4"
                strokeLinejoin="round"
              />
            )}
            {style === "line" &&
              drawn.map((d, i) => <circle key={d.date} cx={x(now + 1 + i)} cy={y(d.close)} r="4" fill="var(--s1)" stroke="var(--raised)" strokeWidth="2" />)}
          </>
        )}
        {style === "line" && <circle cx={x(now)} cy={y(last.close)} r="5" fill="var(--ink)" stroke="var(--canvas)" strokeWidth="2" />}
        {total > now && (
          <text x={W - R - 6} y={TOP - 14} textAnchor="end" fontSize="12" fontWeight="700" fill="var(--ink)">
            Our guess
          </text>
        )}
        {at !== null && <line x1={x(at)} x2={x(at)} y1={TOP} y2={H - B} stroke="var(--soft)" />}
        {[0, Math.floor(now / 2), now].map((i, k) => (
          <text key={i} x={k === 0 ? L : x(i)} y={H - 10} textAnchor={k === 0 ? "start" : "middle"} fontSize="12" fill="var(--soft)">
            {shortDay(past[i]!.date)}
          </text>
        ))}
        {total > now && (
          <text x={W - R} y={H - 10} textAnchor="end" fontSize="12" fill="var(--soft)">
            {shortDay((final ?? end!).date)}
          </text>
        )}
      </svg>
      <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {style === "candles" ? (
          (
            [
              ["Price rose that day", "var(--canvas)", "var(--up)"],
              ["Price fell that day", "var(--down)", "var(--down)"],
              ...(final ? [["Our guess (hollow up, solid down)", "var(--canvas)", "var(--s1)"] as const] : []),
            ] as const
          ).map(([label, fill, stroke]) => (
            <li key={label} className="flex items-center gap-1.5">
              <svg width="12" height="16" aria-hidden="true">
                <rect x="1.5" y="1.5" width="9" height="13" rx="1.5" fill={fill} stroke={stroke} strokeWidth="1.75" />
              </svg>
              {label}
            </li>
          ))
        ) : (
          <>
            <li className="flex items-center gap-1.5">
              <svg width="20" height="8" aria-hidden="true">
                <line x1="0" x2="20" y1="4" y2="4" stroke="var(--ink)" strokeWidth="2.5" />
              </svg>
              Real closing price
            </li>
            {final && (
              <li className="flex items-center gap-1.5">
                <svg width="20" height="8" aria-hidden="true">
                  <line x1="0" x2="20" y1="4" y2="4" stroke="var(--s1)" strokeWidth="2.5" strokeDasharray="6 4" />
                </svg>
                Our guess
              </li>
            )}
          </>
        )}
        {end && (
          <li className="flex items-center gap-1.5">
            <svg width="16" height="12" aria-hidden="true">
              <rect width="16" height="12" rx="2" fill="var(--s1)" opacity="0.28" />
            </svg>
            Where it usually stays (8 times in 10)
          </li>
        )}
      </ul>
      <details className="mt-2 text-sm">
        <summary className="text-soft">Show as a table</summary>
        <div className="mt-2 max-h-72 overflow-auto" tabIndex={0} role="region" aria-label={`${title} table`}>
          {total > now && (
            <table className="table">
              <thead>
                <tr>
                  <th>Coming day</th>
                  <th>Guessed open</th>
                  <th>Guessed close</th>
                  <th>8 times in 10</th>
                  <th>5 times in 10</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: total - now }, (_, i) => (
                  <tr key={i}>
                    <td>{plainDay((drawn[i] ?? steps[i])!.date)}</td>
                    <td>{drawn[i] ? usd(drawn[i].open) : "–"}</td>
                    <td>{drawn[i] ? usd(drawn[i].close) : "–"}</td>
                    <td>{steps[i] ? `${usd(steps[i].low80)} to ${usd(steps[i].high80)}` : "–"}</td>
                    <td>{steps[i] ? `${usd(steps[i].low50)} to ${usd(steps[i].high50)}` : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <table className="table mt-4">
            <thead>
              <tr>
                <th>Day</th>
                <th>Open</th>
                <th>Close</th>
                <th>Low</th>
                <th>High</th>
              </tr>
            </thead>
            <tbody>
              {[...past].reverse().map((d) => (
                <tr key={d.date}>
                  <td>{plainDay(d.date)}</td>
                  <td>{usd(d.open)}</td>
                  <td>{usd(d.close)}</td>
                  <td>{usd(d.low)}</td>
                  <td>{usd(d.high)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
