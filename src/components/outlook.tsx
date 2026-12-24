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
export interface Day {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}
/** A bar per past day, then a widening range. There is no centre line, because the method has no view on direction. */
export function OutlookChart({ symbol, past, o }: { symbol: string; past: Day[]; o: Outlook | null }) {
  const [at, setAt] = useState<number | null>(null),
    ref = useRef<SVGSVGElement>(null),
    id = useId(),
    steps = o?.steps ?? [],
    now = past.length - 1,
    total = now + steps.length,
    end = steps.at(-1),
    last = past[now]!,
    vs = [...past.flatMap((d) => [d.low, d.high]), ...(end ? [end.low80, end.high80] : [])],
    pad = (Math.max(...vs) - Math.min(...vs)) * 0.06 || 1,
    lo = Math.min(...vs) - pad,
    hi = Math.max(...vs) + pad,
    slot = (W - L - R) / (total + 1),
    // Half a slot at each edge keeps the first and last bars inside the plot.
    x = (i: number) => L + (i + 0.5) * slot,
    body = Math.max(4, slot * 0.6),
    y = (v: number) => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - B),
    p = (i: number, v: number) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`,
    band = (low: "low80" | "low50", high: "high80" | "high50") =>
      [p(now, last.close), ...steps.map((s, i) => p(now + 1 + i, s[high])), ...steps.map((s, i) => p(now + 1 + i, s[low])).reverse()].join(" "),
    move = (i: number) => setAt(Math.max(0, Math.min(total, i))),
    step = at !== null && at > now ? steps[at - now - 1]! : null,
    digits = hi - lo < 5 ? 2 : 0,
    day = at !== null && at <= now ? past[at]! : null,
    title = `${symbol}, daily prices for the past month${end ? ` and the range for the next ${steps.length} sessions` : ""}`;
  return (
    <figure>
      <figcaption className="text-sm text-soft">{title}</figcaption>
      <ul className="my-1 flex min-h-6 flex-wrap gap-x-5 text-sm">
        {[
          ["Closed above its open", "var(--canvas)"],
          ["Closed below its open", "var(--ink)"],
        ].map(([label, fill]) => (
          <li key={label} className="flex items-center gap-1.5">
            <svg width="10" height="14" aria-hidden="true">
              <rect x="1" y="1" width="8" height="12" fill={fill} stroke="var(--ink)" strokeWidth="1.5" />
            </svg>
            {label}
          </li>
        ))}
        {(
          [
            ["80% range", 0.16, step && `${usd(step.low80)} to ${usd(step.high80)}`],
            ["50% range", 0.42, step && `${usd(step.low50)} to ${usd(step.high50)}`],
          ] as const
        ).map(([label, opacity, value]) =>
          !end ? null : (
            <li key={label} className="flex items-center gap-1.5">
              <svg width="14" height="12" aria-hidden="true">
                <rect width="14" height="12" fill="var(--s1)" opacity={opacity} />
              </svg>
              {label} {value && <span className="text-soft">{value}</span>}
            </li>
          ),
        )}
        {step && <li className="text-soft">{plainDay(step.date)}</li>}
        {day && (
          <li className="text-soft">
            {plainDay(day.date)}: opened {usd(day.open)}, closed {usd(day.close)}, between {usd(day.low)} and {usd(day.high)}
          </li>
        )}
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
        >{`${title}. ${plainDay(last.date)}: opened ${usd(last.open)}, closed ${usd(last.close)}.${end ? ` By ${plainDay(end.date)}, 80% range ${usd(end.low80)} to ${usd(end.high80)}.` : ""} A table follows.`}</title>
        {ticks(lo, hi).map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--rule)" />
            <text x={W - R + 8} y={y(v) + 4} fontSize="12" fill="var(--soft)">
              {v.toFixed(digits)}
            </text>
          </g>
        ))}
        {end && (
          <>
            <polygon points={band("low80", "high80")} fill="var(--s1)" opacity="0.16" />
            <polygon points={band("low50", "high50")} fill="var(--s1)" opacity="0.31" />
          </>
        )}
        {past.map((d, i) => {
          const top = y(Math.max(d.open, d.close));
          return (
            <g key={d.date} stroke="var(--ink)" strokeWidth="1.5">
              <line x1={x(i)} x2={x(i)} y1={y(d.high)} y2={y(d.low)} />
              <rect
                x={x(i) - body / 2}
                y={top}
                width={body}
                height={Math.max(1, y(Math.min(d.open, d.close)) - top)}
                fill={d.close >= d.open ? "var(--canvas)" : "var(--ink)"}
              />
            </g>
          );
        })}
        <text x={x(now) + body / 2} y={19} textAnchor="end" fontSize="12" fill="var(--ink)">
          Open {usd(last.open)}, close {usd(last.close)}
        </text>
        {at !== null && <line x1={x(at)} x2={x(at)} y1={TOP} y2={H - B} stroke="var(--soft)" strokeDasharray="2 3" />}
        <text x={L} y={H - 6} fontSize="12" fill="var(--soft)">
          {plainDay(past[0]!.date)}
        </text>
        <text x={W - R} y={H - 6} textAnchor="end" fontSize="12" fill="var(--soft)">
          {plainDay(end?.date ?? last.date)}
        </text>
      </svg>
      <details className="text-sm">
        <summary className="text-soft">Show as a table</summary>
        <div className="mt-2 max-h-72 overflow-auto" tabIndex={0} role="region" aria-label={`${title} table`}>
          {end && (
            <table className="table">
              <thead>
                <tr>
                  <th>Close on</th>
                  <th>80% range</th>
                  <th>50% range</th>
                </tr>
              </thead>
              <tbody>
                {steps.map((s) => (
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
