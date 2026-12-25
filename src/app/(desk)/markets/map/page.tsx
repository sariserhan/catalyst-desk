import type { Metadata } from "next";
import { dateTime, plainDay, shortDay } from "@/components/format";
import { Change, Heatmap, MoveList, Top, UpDown, Waiting } from "@/components/market";
import { Guide, Section } from "@/components/ui";
import { weighted } from "@/domain/market";
import { ready } from "@/server/db";
import { board, dayMovers, lists } from "@/server/market";
import { appNow, shell } from "@/server/queries";
export const metadata: Metadata = { title: "Market map" };
export default async function MarketMap() {
  const sql = await ready(),
    now = await appNow(sql),
    [l, m, sh] = await Promise.all([lists(sql, now, ["market:now"]), dayMovers(sql, now), shell()]),
    b = await board(sql, l),
    groups = [...Map.groupBy(b?.tiles ?? [], (t) => t.group)]
      .map(([name, list]) => ({ name, n: list.length, change: weighted(list) }))
      .sort((x, y) => y.change - x.change);
  return (
    <div className="space-y-6">
      <Top title="Which stocks moved, and why?">
        First the 100 largest companies right now, then the biggest moves of the last finished day among all stocks this app follows.
      </Top>
      <Guide
        items={[
          ["The map", "Each box is a company. The bigger the box, the more the company is worth. The color shows the day’s move."],
          [
            "Look at the label under a move",
            "“Real news found” means there is a proven story. “No confirmed reason found” means nobody knows, or this app missed it.",
          ],
          ["Shares traded", "5× means five times as many shares changed hands as on a normal day. A move with heavy trading is taken more seriously."],
          ["What not to do", "Do not chase a stock because it rose 20% today. Many of these fall back within days."],
        ]}
      />
      <Section title="The 100 largest companies" aside={b ? (sh.phase === "open" ? `${dateTime(b.at)}, 15 minutes late` : `${shortDay(b.day)} close`) : null}>
        {b ? (
          <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
            <Heatmap tiles={b.tiles} />
            <div className="space-y-5">
              <UpDown up={b.tiles.filter((t) => t.change > 0).length} down={b.tiles.filter((t) => t.change < 0).length} of="of the 100 largest" />
              <div>
                <h3 className="mb-1">By industry</h3>
                <ul className="divide-y divide-rule text-sm">
                  {groups.map((g) => (
                    <li key={g.name} className="flex justify-between gap-3 py-1.5">
                      <span>
                        {g.name} <span className="text-soft">({g.n})</span>
                      </span>
                      <Change value={g.change} />
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ) : (
          <Waiting when="Prices arrive every 15 minutes while the market is open." />
        )}
      </Section>
      {m && (
        <>
          <Section
            title="All followed stocks"
            about={`Stocks that trade enough for a move to mean something. Final prices from ${plainDay(m.day)}.`}
            aside={`${m.rose + m.fell + m.same} stocks`}
          >
            <UpDown up={m.rose} down={m.fell} of={m.same ? `and ${m.same} did not move` : ""} />
          </Section>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Section title="Rose the most">
              <MoveList list={m.up} />
            </Section>
            <Section title="Fell the most">
              <MoveList list={m.down} />
            </Section>
            <Section title="Traded far more than normal" about="Something may be happening, even if the price hardly moved.">
              {m.busy.length ? <MoveList list={m.busy} busy /> : <p className="text-sm text-soft">Nothing traded at twice its normal pace.</p>}
            </Section>
          </div>
        </>
      )}
      <p className="text-xs text-soft">Prices by Alpaca, 15 minutes late. These pages never change this app’s scores.</p>
    </div>
  );
}
