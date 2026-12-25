"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Tick } from "@/server/market";
import { pct } from "./format";
const KEY = "ticker-paused";
const Row = ({ list, copy = false }: { list: Tick[]; copy?: boolean }) => (
  <ul aria-hidden={copy || undefined} className={`flex shrink-0 items-center ${copy ? "motion-reduce:hidden" : ""}`}>
    {list.map((t) => (
      <li key={t.href + t.label} className="shrink-0">
        <Link href={t.href} prefetch={false} tabIndex={copy ? -1 : undefined} title={t.name} className="flex items-baseline gap-1.5 px-3 py-2 hover:bg-raised">
          <span className="font-semibold">{t.label}</span>
          <span className={t.change > 0 ? "text-good" : t.change < 0 ? "text-bad" : "text-soft"}>{pct(t.change, 2)}</span>
          {t.note && <span className="text-xs text-soft">{t.note}</span>}
        </Link>
      </li>
    ))}
  </ul>
);
/** Prices sliding past at the top of every page. They rest under the pointer, on keyboard focus and when paused, and never move for someone who asked for less motion. */
export function Ticker({ list, open, when }: { list: Tick[]; open: boolean; when: string }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    // Read after the first paint, because the server cannot know the choice.
    const t = setTimeout(() => {
      try {
        if (localStorage.getItem(KEY) === "1") setPaused(true);
      } catch {}
    });
    return () => clearTimeout(t);
  }, []);
  const toggle = () => {
    setPaused(!paused);
    try {
      localStorage.setItem(KEY, paused ? "0" : "1");
    } catch {}
  };
  return (
    <section aria-label="Prices today" className="flex items-center border-b bg-canvas text-sm whitespace-nowrap">
      <p className="flex shrink-0 items-center gap-2 py-2 pr-3 pl-4 font-medium lg:pl-6">
        <span aria-hidden="true" className={`size-2 rounded-full ${open ? "bg-up" : "bg-soft"}`} />
        <span className="max-sm:sr-only">Market {open ? "open" : "closed"}</span>
      </p>
      <div
        className="ticker min-w-0 flex-1 overflow-hidden border-x motion-reduce:overflow-x-auto"
        data-paused={paused || undefined}
        // Tabbing through the links can scroll the strip. It starts from its own place again afterwards.
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.scrollLeft = 0;
        }}
      >
        <div className="ticker-track flex w-max">
          <Row list={list} />
          <Row list={list} copy />
        </div>
      </div>
      <p className="shrink-0 px-3 text-xs text-soft max-md:hidden">{when}</p>
      <button
        type="button"
        onClick={toggle}
        aria-label={paused ? "Let the prices slide" : "Stop the sliding prices"}
        className="mr-2 flex size-8 shrink-0 items-center justify-center rounded-md text-soft hover:bg-raised hover:text-ink motion-reduce:hidden max-md:ml-2 lg:mr-4"
      >
        <svg viewBox="0 0 12 12" className="size-3" fill="currentColor" aria-hidden="true">
          <path d={paused ? "M3 1.5v9l7-4.5z" : "M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z"} />
        </svg>
      </button>
    </section>
  );
}
