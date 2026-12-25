"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
interface Item {
  href: string;
  label: string;
  icon: string;
  inside?: [string, string][];
}
const ITEMS: Item[] = [
  { href: "/", label: "Home", icon: "M3 11 12 4l9 7M5.5 9.5V20h13V9.5" },
  { href: "/today", label: "Today", icon: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4" },
  { href: "/stories", label: "Stories", icon: "M4 5h13v15H6a2 2 0 0 1-2-2zM17 9h3v9a2 2 0 0 1-2 2M7.5 9h6M7.5 13h6" },
  {
    href: "/markets",
    label: "Markets",
    icon: "M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6",
    inside: [
      ["/markets", "Stocks"],
      ["/markets/etfs", "ETFs"],
      ["/markets/map", "Map"],
      ["/markets/options", "Options"],
      ["/markets/earnings", "Earnings"],
      ["/markets/macro", "Macro"],
    ],
  },
  {
    href: "/talk",
    label: "Alternative Data",
    icon: "M12 8c4.4 0 8-1.1 8-2.5S16.4 3 12 3 4 4.1 4 5.5 7.6 8 12 8M4 5.5v13C4 19.9 7.6 21 12 21s8-1.1 8-2.5v-13M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5",
    inside: [
      ["/talk", "Talk and mood"],
      ["/trades", "Insiders"],
      ["/trades/congress", "Congress"],
      ["/investors", "Big investors"],
      ["/products", "Products"],
    ],
  },
  {
    href: "/feeds/news",
    label: "Feeds",
    icon: "M5 18.5a1 1 0 1 0 0-.01M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16",
    inside: [
      ["/feeds/news", "News"],
      ["/feeds/x", "X"],
      ["/feeds/reddit", "Reddit"],
      ["/feeds/substack", "Substack"],
      ["/feeds/youtube", "YouTube"],
      ["/feeds/bluesky", "Bluesky"],
    ],
  },
  { href: "/search", label: "Search", icon: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4.5 4.5" },
  { href: "/position", label: "Position", icon: "M4 8h16v11H4zM9 8V5h6v3M4 13h16" },
  { href: "/results", label: "Results", icon: "M4 20h16M7 17v-5M12 17V6M17 17V9" },
  { href: "/settings", label: "Settings", icon: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4" },
  { href: "/learn", label: "Learn", icon: "M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14" },
];
const under = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
/** The longest match wins, so the Congress page does not also light up Insiders. */
const active = (path: string, list: [string, string][]) => list.filter(([h]) => under(path, h)).sort((a, b) => b[0].length - a[0].length)[0]?.[0];
const LOOK =
  "flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-soft hover:bg-raised hover:text-ink aria-[current]:bg-raised aria-[current]:text-ink";
/** The main menu. Down the left side on a wide screen, scrolling rows under the name on a phone. A group shows its pages while one of them is open. */
export function Menu({ unread, urgent, row = false }: { unread: number; urgent: boolean; row?: boolean }) {
  const path = usePathname(),
    open = ITEMS.find((i) => i.inside && active(path, i.inside)),
    here = open?.inside && active(path, open.inside),
    pages = open?.inside?.map(([href, label]) => (
      <Link key={href} href={href} aria-current={href === here ? "page" : undefined} className={`${LOOK} ${row ? "" : "ml-7 py-1 font-normal"}`}>
        {label}
      </Link>
    ));
  return (
    <nav aria-label="Main" className={row ? "space-y-1 lg:hidden" : "space-y-0.5 px-2"}>
      <div className={row ? "relative -mx-4 flex gap-1 overflow-x-auto px-4" : "space-y-0.5"}>
        {ITEMS.map((item) => (
          <div key={item.href} className="shrink-0 space-y-0.5">
            <Link
              href={item.href}
              aria-current={!item.inside && under(path, item.href) ? "page" : undefined}
              aria-expanded={item.inside ? item === open : undefined}
              className={`${LOOK} aria-expanded:text-ink`}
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
                <path d={item.icon} />
              </svg>
              {item.label}
              {item.inside ? (
                <svg
                  viewBox="0 0 12 12"
                  className={`size-3 lg:ml-auto ${item === open ? "" : "-rotate-90"}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  aria-hidden="true"
                >
                  <path d="m2.5 4.5 3.5 3.5 3.5-3.5" />
                </svg>
              ) : null}
              {item.label === "Position" && unread ? (
                <span className={`tag ${urgent ? "bg-bad-wash text-bad" : "bg-raised text-soft"}`}>
                  {unread}
                  <span className="sr-only"> unread alerts</span>
                </span>
              ) : null}
            </Link>
            {!row && item === open ? pages : null}
          </div>
        ))}
      </div>
      {row && pages ? <div className="relative -mx-4 flex gap-1 overflow-x-auto border-t px-4 pt-1">{pages}</div> : null}
    </nav>
  );
}
