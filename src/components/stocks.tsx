"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { Stock } from "@/server/queries";
import { STAGE, STATE, type Tone } from "./format";
import { StateTag } from "./ui";
/** Shorter than the labels on the story page, to fit the narrow column. */
const NEWS: Record<string, string> = { reported: "Reported", unverified: "Rumor", expired: "Old news" },
  INK: Record<Tone, string> = { good: "text-good", open: "text-open", bad: "text-bad", plain: "text-soft" },
  about = (s: Stock) =>
    [
      s.name,
      s.state && STATE[s.state] ? `${STATE[s.state]!.label}: ${STATE[s.state]!.plain}` : "",
      s.stage && STAGE[s.stage] ? `${STAGE[s.stage]!.label} news: ${STAGE[s.stage]!.plain}.` : "",
    ]
      .filter(Boolean)
      .join("\n");
/** Every stock the app has looked into. Down the left edge on a wide screen, folded under the header on a narrow one. */
export function Stocks({ list, folded = false }: { list: Stock[]; folded?: boolean }) {
  const path = usePathname(),
    box = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = box.current?.querySelector<HTMLElement>("[aria-current]");
    if (on)
      box.current!.scrollTop = Math.max(0, Math.min(box.current!.scrollTop, on.offsetTop - 60), on.offsetTop + on.offsetHeight - box.current!.clientHeight);
  }, [path]);
  const links = (
    <ul className={folded ? "grid grid-cols-2 gap-x-2 sm:grid-cols-3" : "px-2 pb-4"}>
      {list.map((s) => (
        <li key={s.symbol} className="min-w-0">
          <Link
            href={`/event/${s.events[0]}`}
            prefetch={false}
            title={about(s)}
            aria-current={s.events.some((e) => path === `/event/${e}`) ? "page" : undefined}
            onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}
            className="block rounded-md px-2 py-1.5 leading-5 hover:bg-raised aria-[current]:bg-good-wash"
          >
            <span className="flex flex-wrap items-center justify-between gap-x-2">
              <span className="text-sm font-semibold">
                {s.symbol} {s.foreign && <span className="text-xs font-normal text-soft">Foreign</span>}
              </span>
              {s.state && <StateTag state={s.state} />}
            </span>
            <span className="block truncate text-xs text-soft">
              {s.stage && <span className={`font-medium ${INK[STAGE[s.stage]?.tone ?? "plain"]}`}>{NEWS[s.stage] ?? STAGE[s.stage]?.label ?? s.stage}</span>}
              {s.stage && " · "}
              {s.name}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
  if (folded)
    return (
      <details className="border-b px-4 py-2 lg:hidden">
        <summary className="text-sm font-medium">Stocks ({list.length})</summary>
        <nav ref={box} aria-label="Stocks" className="relative mt-2 max-h-[60vh] overflow-y-auto">
          {links}
        </nav>
      </details>
    );
  return (
    <nav ref={box} aria-label="Stocks" className="relative min-h-0 flex-1 overflow-y-auto border-t">
      <div className="sticky top-0 bg-canvas px-4 py-3">
        <h2 className="text-sm">
          Stocks <span className="font-normal text-soft">({list.length})</span>
        </h2>
      </div>
      {list.length ? links : <p className="px-4 py-3 text-sm text-soft">Stocks appear here once there is news about them.</p>}
    </nav>
  );
}
