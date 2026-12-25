"use client";
import { useId, useRef, useState } from "react";
import { dateTime, pct, time, usd } from "./format";
export interface Mark {
  t: number;
  label: string;
  tone: "good" | "open" | "bad";
}
const W = 720,
  H = 246,
  L = 8,
  R = 58,
  TOP = 50,
  B = 24;
export function ticks(lo: number, hi: number) {
  const raw = (hi - lo) / 4 || 1,
    p = 10 ** Math.floor(Math.log10(raw)),
    step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!,
    out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}
/** Trading time only: nights and weekends take no width. */
export function PriceChart({ points, marks, baseline, title }: { points: { t: number; c: number }[]; marks: Mark[]; baseline: number | null; title: string }) {
  const [at, setAt] = useState<number | null>(null),
    ref = useRef<SVGSVGElement>(null),
    id = useId();
  if (points.length < 2) return <p className="text-sm text-soft">Not enough price history to draw a chart.</p>;
  const vs = [...points.map((p) => p.c), ...(baseline ? [baseline] : [])],
    pad = (Math.max(...vs) - Math.min(...vs)) * 0.08 || 1,
    lo = Math.min(...vs) - pad,
    hi = Math.max(...vs) + pad,
    x = (i: number) => L + (i / (points.length - 1)) * (W - L - R),
    y = (v: number) => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - B),
    near = (t: number) => {
      const i = points.findIndex((p) => p.t >= t);
      return i < 0 ? points.length - 1 : i;
    };
  const cur = at === null ? null : points[at]!,
    last = points.length - 1,
    days = points
      .map((p, i) => ({ i, d: new Date(p.t).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }) }))
      .filter((p, i, a) => i === 0 || a[i - 1]!.d !== p.d);
  return (
    <figure>
      <figcaption className="mb-1 flex min-h-6 flex-wrap justify-between gap-x-4 text-sm">
        <span className="text-soft">{title}</span>
        <span aria-live="off">
          {cur ? (
            <>
              <strong className="font-semibold">{usd(cur.c)}</strong> {dateTime(cur.t)}
            </>
          ) : null}
        </span>
      </figcaption>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={id}
        className="chart h-auto w-full touch-pan-y"
        tabIndex={0}
        onPointerMove={(e) => {
          const b = ref.current!.getBoundingClientRect(),
            px = ((e.clientX - b.left) / b.width) * W;
          setAt(Math.max(0, Math.min(last, Math.round(((px - L) / (W - L - R)) * last))));
        }}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            setAt((v) => Math.max(0, Math.min(last, (v ?? last) + (e.key === "ArrowLeft" ? -1 : 1))));
          }
        }}
      >
        <title id={id}>{`${title}. From ${usd(points[0]!.c)} to ${usd(points[last]!.c)}. A table follows.`}</title>
        {ticks(lo, hi).map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--rule)" />
            <text x={W - R + 8} y={y(v) + 4} fontSize="12" fill="var(--soft)">
              {v.toFixed(hi - lo < 5 ? 2 : 0)}
            </text>
          </g>
        ))}
        {days.map((d, k) =>
          k === 0 && days[1] && x(days[1].i) - x(d.i) < 50 ? null : (
            <text key={d.i} x={x(d.i)} y={H - 6} fontSize="12" fill="var(--soft)">
              {d.d}
            </text>
          ),
        )}
        {baseline && <line x1={L} x2={W - R} y1={y(baseline)} y2={y(baseline)} stroke="var(--soft)" strokeWidth="1.5" strokeDasharray="6 4" />}
        {marks.map((m, k) => (
          <g key={m.label}>
            <line x1={x(near(m.t))} x2={x(near(m.t))} y1={k % 2 ? 30 : 8} y2={H - B} stroke={`var(--${m.tone})`} />
            <text
              x={x(near(m.t)) + (near(m.t) > last * 0.6 ? -6 : 6)}
              y={k % 2 ? 42 : 19}
              textAnchor={near(m.t) > last * 0.6 ? "end" : "start"}
              fontSize="12"
              fill="var(--ink)"
            >
              {m.label} {time(m.t)}
            </text>
          </g>
        ))}
        <polyline
          points={points.map((p, i) => `${x(i).toFixed(1)},${y(p.c).toFixed(1)}`).join(" ")}
          fill="none"
          stroke="var(--ink)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={x(at ?? last)} cy={y(points[at ?? last]!.c)} r="5" fill="var(--ink)" stroke="var(--canvas)" strokeWidth="2" />
        {at !== null && <line x1={x(at)} x2={x(at)} y1={TOP} y2={H - B} stroke="var(--soft)" />}
      </svg>
      <details className="text-sm">
        <summary className="text-soft">Show as a table</summary>
        <div className="mt-2 max-h-56 overflow-auto" tabIndex={0} role="region" aria-label={`${title} table`}>
          <table className="table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Price</th>
              </tr>
            </thead>
            <tbody>
              {baseline && (
                <tr>
                  <td>Price before the release</td>
                  <td>{usd(baseline)}</td>
                </tr>
              )}
              {marks.map((m) => (
                <tr key={m.label}>
                  <td>
                    {m.label}: {dateTime(m.t)}
                  </td>
                  <td>{usd(points[near(m.t)]!.c)}</td>
                </tr>
              ))}
              {[...points]
                .reverse()
                .slice(0, 60)
                .map((p) => (
                  <tr key={p.t}>
                    <td>{dateTime(p.t)}</td>
                    <td>{usd(p.c)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
export interface Series {
  key: string;
  label: string;
  points: { t: number; v: number }[];
}
const HUE = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)"];
export function Lines({ series, title, unit, half }: { series: Series[]; title: string; unit: "usd" | "pct"; half?: boolean }) {
  // Room for a signed percentage at the larger phone text size.
  const R = 88;
  const [at, setAt] = useState<number | null>(null),
    ref = useRef<SVGSVGElement>(null),
    id = useId(),
    ts = [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort((a, b) => a - b);
  if (ts.length < 2) return <p className="text-sm text-soft">Not enough history to draw this yet.</p>;
  const vs = series.flatMap((s) => s.points.map((p) => p.v)),
    span = Math.max(...vs) - Math.min(...vs) || 1,
    lo = Math.min(...vs) - span * 0.06,
    hi = Math.max(...vs) + span * 0.06,
    // Small moves need a second decimal, or neighbouring gridlines read the same.
    fine = span < 0.02 ? 2 : 1,
    brief = new Date(ts[0]!).toDateString() === new Date(ts.at(-1)!).toDateString(),
    idx = new Map(ts.map((t, i) => [t, i])),
    x = (t: number) => L + (idx.get(t)! / (ts.length - 1)) * (W - L - R),
    y = (v: number) => 10 + (1 - (v - lo) / (hi - lo)) * (H - 10 - B),
    show = (v: number) => (unit === "usd" ? usd(v, 0) : pct(Math.abs(v) < 0.5 / 10 ** (fine + 2) ? 0 : v, fine)),
    value = (s: Series, t: number) => s.points.filter((p) => p.t <= t).at(-1)?.v;
  const t = ts[at ?? ts.length - 1]!;
  return (
    <figure>
      <figcaption className="text-sm text-soft">{title}</figcaption>
      <ul className="my-1 flex flex-wrap gap-x-5 text-sm" aria-label={`Values at ${dateTime(t)}`}>
        {series.map((s, i) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <svg width="14" height="8" aria-hidden="true">
              <line x1="0" x2="14" y1="4" y2="4" stroke={HUE[i]} strokeWidth="3" />
            </svg>
            {s.label} <span className="text-soft">{value(s, t) === undefined ? "–" : show(value(s, t)!)}</span>
          </li>
        ))}
        <li className="text-soft">{dateTime(t)}</li>
      </ul>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={id}
        className={`chart h-auto w-full touch-pan-y ${half ? "chart-half" : ""}`}
        onPointerMove={(e) => {
          const b = ref.current!.getBoundingClientRect();
          setAt(Math.max(0, Math.min(ts.length - 1, Math.round(((((e.clientX - b.left) / b.width) * W - L) / (W - L - R)) * (ts.length - 1)))));
        }}
        onPointerLeave={() => setAt(null)}
      >
        <title id={id}>{`${title}. A table follows.`}</title>
        {ticks(lo, hi).map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--rule)" />
            <text x={W - R + 6} y={y(v) + 4} fontSize="12" fill="var(--soft)">
              {show(v)}
            </text>
          </g>
        ))}
        {[ts[0]!, ts.at(-1)!].map((v, i) => (
          <text key={v} x={i ? W - R : L} y={H - 6} textAnchor={i ? "end" : "start"} fontSize="12" fill="var(--soft)">
            {brief ? time(v) : new Date(v).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" })}
          </text>
        ))}
        {series.map((s, i) => (
          <polyline
            key={s.key}
            points={s.points.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ")}
            fill="none"
            stroke={HUE[i]}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        ))}
        {at !== null && <line x1={x(t)} x2={x(t)} y1={10} y2={H - B} stroke="var(--soft)" />}
      </svg>
      <details className="text-sm">
        <summary className="text-soft">Show as a table</summary>
        <div className="mt-2 max-h-56 overflow-auto" tabIndex={0} role="region" aria-label={`${title} table`}>
          <table className="table">
            <thead>
              <tr>
                <th>Time</th>
                {series.map((s) => (
                  <th key={s.key}>{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...ts]
                .reverse()
                .slice(0, 60)
                .map((v) => (
                  <tr key={v}>
                    <td>{dateTime(v)}</td>
                    {series.map((s) => (
                      <td key={s.key}>{value(s, v) === undefined ? "–" : show(value(s, v)!)}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
