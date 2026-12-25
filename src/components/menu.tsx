"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
const ITEMS: [string, string, string][] = [
  ["/", "Today", "M3 11 12 4l9 7M5.5 9.5V20h13V9.5"],
  ["/talk", "Talk", "M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5"],
  ["/trades", "Insiders", "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M3 20c0-4 2.5-6 6-6s6 2 6 6M16 4.5a3.5 3.5 0 0 1 0 6M18 14.5c2 .8 3 2.7 3 5.5"],
  ["/search", "Search", "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4.5 4.5"],
  ["/position", "Position", "M4 8h16v11H4zM9 8V5h6v3M4 13h16"],
  ["/results", "Results", "M4 20h16M7 17v-5M12 17V6M17 17V9"],
  ["/settings", "Settings", "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4"],
  ["/learn", "Learn", "M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14"],
];
/** The main menu. Down the left side on a wide screen, a scrolling row under the name on a phone. */
export function Menu({ unread, urgent, row = false }: { unread: number; urgent: boolean; row?: boolean }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className={row ? "relative -mx-4 flex gap-1 overflow-x-auto px-4 lg:hidden" : "space-y-0.5 px-2"}>
      {ITEMS.map(([href, label, icon]) => (
        <Link
          key={href}
          href={href}
          aria-current={(href === "/" ? path === "/" : path.startsWith(href)) ? "page" : undefined}
          className="flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-soft hover:bg-raised hover:text-ink aria-[current]:bg-raised aria-[current]:text-ink"
        >
          <svg
            viewBox="0 0 24 24"
            className="size-[18px] shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={icon} />
          </svg>
          {label}
          {label === "Position" && unread ? (
            <span className={`tag ${urgent ? "bg-bad-wash text-bad" : "bg-raised text-soft"}`}>
              {unread}
              <span className="sr-only"> unread alerts</span>
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
