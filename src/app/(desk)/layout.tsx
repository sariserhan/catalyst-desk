import Link from "next/link";
import { ActionForm, Live, SearchKey } from "@/components/client";
import { dateTime, day, time } from "@/components/format";
import { Stocks } from "@/components/stocks";
import { Tag } from "@/components/ui";
import { demoControl, logout, runSearch } from "@/server/actions";
import { requireOwner } from "@/server/auth";
import { shell, stocks } from "@/server/queries";
export default async function Desk({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const [s, list] = await Promise.all([shell(), stocks()]),
    demo = s.mode === "demo";
  const market =
    s.phase === "open"
      ? `Open until ${time(s.session!.closeAt)}${s.session!.earlyClose ? " (early close)" : ""}`
      : s.phase === "closed"
        ? `Closed. Opens ${s.next ? `${day(s.next.openAt)}, ${time(s.next.openAt)}` : "unknown"}`
        : "Exchange calendar unavailable";
  const stalled = !demo && (s.beatAge === null || s.beatAge > 180);
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only">
        Skip to content
      </a>
      <div className="lg:grid lg:grid-cols-[var(--rail)_minmax(0,1fr)]">
        <Stocks list={list} />
        <div className="min-w-0">
          {demo ? (
            <div className="border-b bg-open-wash">
              <div className="page flex flex-wrap items-center gap-x-4 gap-y-1 py-1.5 text-sm">
                <strong className="font-semibold text-open">Simulated data</strong>
                <span>Fictional companies and prices. {dateTime(s.now)}</span>
                <div className="sm:ml-auto">
                  <ActionForm action={demoControl} className="flex flex-wrap items-center gap-1.5">
                    <button className="btn min-h-8" name="do" value={s.playing ? "pause" : "play"}>
                      {s.playing ? "Pause" : "Play"}
                    </button>
                    <button className="btn min-h-8" name="do" value="event">
                      Next event
                    </button>
                    <button className="btn min-h-8" name="do" value="session">
                      Next session
                    </button>
                    <button className="btn min-h-8" name="do" value="reset">
                      Reset demo
                    </button>
                  </ActionForm>
                </div>
              </div>
            </div>
          ) : null}
          <Live version="" every={demo ? (s.playing ? 3000 : 15000) : 20000} />
          <SearchKey />
          <header className="border-b">
            <div className="page flex flex-wrap items-center gap-x-6 gap-y-2 py-2.5">
              <Link href="/" className="font-semibold">
                Catalyst Desk
              </Link>
              <nav aria-label="Main" className="order-3 -mx-1 flex w-full gap-x-4 overflow-x-auto px-1 text-sm md:order-none md:w-auto">
                {[
                  ["/", "Today"],
                  ["/search", "Search"],
                  ["/position", "Position"],
                  ["/results", "Results"],
                  ["/settings", "Settings"],
                  ["/learn", "Learn"],
                ].map(([h, l]) => (
                  <Link key={h} href={h!} className="py-1 hover:underline">
                    {l}
                    {l === "Position" && s.unread ? (
                      <span className={`tag ml-1 ${s.urgent ? "bg-bad-wash text-bad" : "bg-raised text-soft"}`}>
                        {s.unread}
                        <span className="sr-only"> unread alerts</span>
                      </span>
                    ) : null}
                  </Link>
                ))}
              </nav>
              <form action={runSearch} role="search" className="ml-auto w-full sm:w-64">
                <label className="sr-only" htmlFor="global-search">
                  Search evidence
                </label>
                <input id="global-search" name="q" className="field" placeholder="Search evidence" aria-keyshortcuts="Control+K Meta+K /" maxLength={200} />
              </form>
            </div>
            <div className="page flex flex-wrap items-center gap-x-5 gap-y-1 pb-2 text-sm text-soft">
              <span>{demo ? "Demo" : "Research"}</span>
              <span>{market}</span>
              <Link href="/settings" className="hover:underline">
                {stalled ? (
                  <Tag tone="bad">Collector is not running</Tag>
                ) : s.failing ? (
                  <Tag tone="open">
                    {s.failing} source{s.failing > 1 ? "s" : ""} failing
                  </Tag>
                ) : s.ok ? (
                  `${s.ok} of ${s.total} sources reporting`
                ) : (
                  "No sources connected"
                )}
              </Link>
              <form action={logout} className="ml-auto">
                <button className="hover:underline">Sign out</button>
              </form>
            </div>
          </header>
          {list.length ? <Stocks list={list} folded /> : null}
          <main id="main" className="page py-6">
            {children}
          </main>
        </div>
      </div>
    </>
  );
}
