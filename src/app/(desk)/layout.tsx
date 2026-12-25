import Link from "next/link";
import { ActionForm, Live, SearchKey } from "@/components/client";
import { dateTime, day, shortDay, time } from "@/components/format";
import { Menu } from "@/components/menu";
import { Stocks } from "@/components/stocks";
import { Ticker } from "@/components/ticker";
import { Tag } from "@/components/ui";
import { demoControl, logout, runSearch } from "@/server/actions";
import { requireOwner } from "@/server/auth";
import { ready } from "@/server/db";
import { ticker } from "@/server/market";
import { shell, stocks } from "@/server/queries";
export default async function Desk({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const [s, list] = await Promise.all([shell(), stocks()]),
    strip = await ticker(await ready(), s.now),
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
        <div className="sticky top-0 hidden h-dvh flex-col overflow-y-auto border-r bg-canvas lg:flex">
          <Link href="/" className="px-4 pt-4 pb-3 text-lg font-semibold tracking-tight">
            Catalyst Desk
          </Link>
          <Menu unread={s.unread} urgent={!!s.urgent} />
          <div className="mt-4 flex min-h-48 flex-1 flex-col">
            <Stocks list={list} />
          </div>
        </div>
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
          {strip ? (
            <Ticker list={strip.list} open={s.phase === "open"} when={s.phase === "open" ? "15 minutes late" : `Prices from ${shortDay(strip.day)}`} />
          ) : null}
          <Live version="" every={demo ? (s.playing ? 3000 : 15000) : 20000} />
          <SearchKey />
          <header className="border-b bg-canvas">
            <div className="page flex flex-wrap items-center gap-x-5 gap-y-2 py-2.5 text-sm text-soft">
              <Link href="/" className="text-base font-semibold text-ink lg:hidden">
                Catalyst Desk
              </Link>
              <form action={runSearch} role="search" className="order-last w-full sm:order-none sm:w-72 lg:w-96">
                <label className="sr-only" htmlFor="global-search">
                  Search evidence
                </label>
                <input id="global-search" name="q" className="field" placeholder="Search evidence" aria-keyshortcuts="Control+K Meta+K /" maxLength={200} />
              </form>
              <span className="sm:ml-auto">
                <span className="font-medium text-ink">{demo ? "Demo" : "Market"}</span> {market}
              </span>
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
              <form action={logout}>
                <button className="hover:underline">Sign out</button>
              </form>
            </div>
            <div className="page pb-2 lg:hidden">
              <Menu unread={s.unread} urgent={!!s.urgent} row />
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
