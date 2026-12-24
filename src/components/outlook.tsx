"use client";
import { useId, useRef, useState } from "react";
import type { Outlook } from "@/domain/outlook";
import { plainDay, usd } from "./format";
import { ticks } from "./charts";
const W = 720,
  H = 260,
  L = 8,
  R = 72,
  TOP = 28,
  B = 24;
/** Past closes, then a widening range. There is no centre line, because the method has no view on direction. */
export function OutlookChart({ symbol, past, o }: { symbol: string; past: { date: string; close: number }[]; o: Outlook }) {
  const [at, setAt] = useState<number | null>(null),
    ref = useRef<SVGSVGElement>(null),
    id = useId(),
    now = past.length - 1,
    total = now + o.steps.length,
    end = o.steps.at(-1)!,
    vs = [...past.map((p) => p.close), end.low80, end.high80],
    pad = (Math.max(...vs) - Math.min(...vs)) * 0.06,
    lo = Math.min(...vs) - pad,
    hi = Math.max(...vs) + pad,
    x = (i: number) => L + (i / total) * (W - L - R),
    y = (v: number) => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - B),
    p = (i: number, v: number) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`,
    band = (low: "low80" | "low50", high: "high80" | "high50") =>
      [p(now, o.from.price), ...o.steps.map((s, i) => p(now + 1 + i, s[high])), ...o.steps.map((s, i) => p(now + 1 + i, s[low])).reverse()].join(" "),
    move = (i: number) => setAt(Math.max(0, Math.min(total, i))),
    step = at !== null && at > now ? o.steps[at - now - 1]! : null,
    digits = hi - lo < 5 ? 2 : 0,
    title = `${symbol}, last ${past.length} closes and the range for the next ${o.steps.length} sessions`;
  return (
    <figure>
      <figcaption className="text-sm text-soft">{title}</figcaption>
      <ul className="my-1 flex min-h-6 flex-wrap gap-x-5 text-sm">
        {(
          [
            ["80% range", 0.16, step && `${usd(step.low80)} to ${usd(step.high80)}`],
            ["50% range", 0.42, step && `${usd(step.low50)} to ${usd(step.high50)}`],
          ] as const
        ).map(([label, opacity, value]) => (
          <li key={label} className="flex items-center gap-1.5">
            <svg width="14" height="12" aria-hidden="true">
              <rect width="14" height="12" fill="var(--s1)" opacity={opacity} />
            </svg>
            {label} {value && <span className="text-soft">{value}</span>}
          </li>
        ))}
        {at !== null && <li className="text-soft">{step ? plainDay(step.date) : `${usd(past[at]!.close)}, ${plainDay(past[at]!.date)}`}</li>}
      </ul>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={id}
        className="chart h-auto w-full touch-pan-y"
        tabIndex={0}
        onPointerMove={(e) => {
          const b = ref.current!.getBoundingClientRect();
          move(Math.round(((((e.clientX - b.left) / b.width) * W - L) / (W - L - R)) * total));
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
        <title id={id}>{`${title}. By ${plainDay(end.date)}, 80% range ${usd(end.low80)} to ${usd(end.high80)}. A table follows.`}</title>
        {ticks(lo, hi).map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--rule)" />
            <text x={W - R + 8} y={y(v) + 4} fontSize="12" fill="var(--soft)">
              {v.toFixed(digits)}
            </text>
          </g>
        ))}
        <polygon points={band("low80", "high80")} fill="var(--s1)" opacity="0.16" />
        <polygon points={band("low50", "high50")} fill="var(--s1)" opacity="0.31" />
        <line x1={x(now)} x2={x(now)} y1={8} y2={H - B} stroke="var(--soft)" />
        <text x={x(now) - 6} y={19} textAnchor="end" fontSize="12" fill="var(--ink)">
          Last close {usd(o.from.price)}
        </text>
        <polyline
          points={past.map((b, i) => p(i, b.close)).join(" ")}
          fill="none"
          stroke="var(--ink)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={x(now)} cy={y(o.from.price)} r="5" fill="var(--ink)" stroke="var(--canvas)" strokeWidth="2" />
        {at !== null && at !== now && <line x1={x(at)} x2={x(at)} y1={TOP} y2={H - B} stroke="var(--soft)" />}
        <text x={L} y={H - 6} fontSize="12" fill="var(--soft)">
          {plainDay(past[0]!.date)}
        </text>
        <text x={W - R} y={H - 6} textAnchor="end" fontSize="12" fill="var(--soft)">
          {plainDay(end.date)}
        </text>
      </svg>
      <details className="text-sm">
        <summary className="text-soft">Show as a table</summary>
        <div className="mt-2 overflow-auto" tabIndex={0} role="region" aria-label={`${title} table`}>
          <table className="table">
            <thead>
              <tr>
                <th>Close on</th>
                <th>80% range</th>
                <th>50% range</th>
              </tr>
            </thead>
            <tbody>
              {o.steps.map((s) => (
                <tr key={s.date}>
                  <td>{plainDay(s.date)}</td>
                  <td>
                    {usd(s.low80)} to {usd(s.high80)}
                  </td>
                  <td>
                    {usd(s.low50)} to {usd(s.high50)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
