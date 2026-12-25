import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ago, dateTime } from "@/components/format";
import { CountLines, Credit, driftText, MOOD, MoodBars, MoodKey, MoodTag, Reason, timesText, Where } from "@/components/talk";
import { CongressList, Filings, InsiderList } from "@/components/trades";
import { Foreign, FOREIGN, Out, Section, StageTag, Tag } from "@/components/ui";
import { moodFrom, moodOf } from "@/domain/talk";
import { ready } from "@/server/db";
import { appNow } from "@/server/queries";
import { talkStock } from "@/server/talk";
const read = (s: string) => decodeURIComponent(s).toUpperCase();
export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  return { title: `Talk about ${read((await params).symbol).slice(0, 12)}` };
}
const TONE: Record<string, { label: string; tone: "good" | "bad" | "plain" }> = {
  positive: { label: "Hopeful", tone: "good" },
  negative: { label: "Worried", tone: "bad" },
  neutral: { label: "Neutral", tone: "plain" },
};
/** Everything known about the talk around one stock, next to what this app could prove. */
export default async function StockTalk({ params }: { params: Promise<{ symbol: string }> }) {
  const symbol = read((await params).symbol);
  if (!/^[A-Z][A-Z.\-]{0,9}$/.test(symbol)) notFound();
  const sql = await ready(),
    now = await appNow(sql),
    s = await talkStock(sql, now, symbol);
  if (!s) notFound();
  const r = s.row,
    ranked = r && "times" in r ? r : null,
    mood = moodOf(r?.tone),
    live =
      s.stories.find((x) => x.stage === "confirmed" && +now - +x.at < 7 * 864e5) ??
      s.stories.find((x) => x.stage !== "expired" && +now - +x.at < 7 * 864e5) ??
      null,
    places = [...new Set(s.links.map((l) => l.where))];
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm">
          <Link className="link" href="/talk">
            Talk
          </Link>
        </p>
        <h1>
          {s.symbol} <span className="font-normal text-soft">{s.name}</span>
        </h1>
        {s.foreign && (
          <div className="mt-2 max-w-prose text-sm">
            <Foreign />
            <p className="mt-1 text-soft">{FOREIGN}</p>
          </div>
        )}
      </div>
      <div className="grid gap-6 md:grid-cols-3">
        <Section title="How loud is it?">
          {ranked ? (
            <>
              <p className="mb-1">
                {ranked.times === null ? (
                  <span className="text-lg font-semibold">New on the list</span>
                ) : (
                  <>
                    <span className="text-3xl font-semibold tracking-tight">{timesText(ranked.times)}</span>{" "}
                    <span className="text-sm text-soft">the normal talk</span>
                  </>
                )}
              </p>
              <CountLines onReddit={ranked.onReddit} everywhere={ranked.everywhere} />
            </>
          ) : (
            <p className="text-sm text-soft">Hardly anybody is talking about it, or it has not been counted lately.</p>
          )}
        </Section>
        <Section title="What is the mood?">
          <MoodTag mood={mood} />
          <p className="mt-2 text-sm text-soft">
            {driftText(r?.scores ?? null) ??
              "Up to 22 stocks are read each trading day. This one gets its turn when it is talked about, watched or in the news."}
          </p>
        </Section>
        <Section title="Is there a real reason?">
          <Reason story={live} />
        </Section>
      </div>
      {r?.scores?.some((x) => x !== null) ? (
        <Section
          title="How has the mood changed?"
          about="One bar for each daily reading, for about a month. A single day means little. Look for several bars in a row on one side."
          aside={r.read_at ? `Read ${dateTime(r.read_at)}` : undefined}
        >
          <MoodBars tall scores={r.scores} label={`${s.symbol}: mood on each of the last ${r.scores.length} readings. ${mood ? MOOD[mood].label : ""}`} />
          <div className="mt-3">
            <MoodKey />
          </div>
          <details className="mt-3 text-sm">
            <summary>Show as a table</summary>
            <table className="table mt-2">
              <thead>
                <tr>
                  <th>Reading</th>
                  <th>Score, 0 is neutral</th>
                </tr>
              </thead>
              <tbody>
                {r.scores.toReversed().map((x, i) => (
                  <tr key={i}>
                    <td>{i ? `${i} before the newest` : "Newest"}</td>
                    <td>{x ?? "No reading"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </Section>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Where do they talk, and in what mood?">
          <Where shares={r?.shares ?? null} />
          {r?.shares?.length ? (
            <ul className="mt-4 divide-y divide-rule text-sm">
              {r.shares
                .filter((x) => x.share > 0)
                .map((x) => (
                  <li key={x.where} className="flex items-center justify-between py-2">
                    <span>{x.where}</span>
                    <MoodTag mood={moodOf(x.tone)} />
                  </li>
                ))}
            </ul>
          ) : null}
        </Section>
        <Section title="What did this app find?" about="Stories it traced and checked, newest first.">
          {s.stories.length ? (
            <ul className="divide-y divide-rule">
              {s.stories.map((x) => (
                <li key={x.id} className="space-y-1 py-2.5">
                  <StageTag stage={x.stage} />
                  <Link className="link block" href={`/event/${x.id}`} prefetch={false}>
                    {x.title}
                  </Link>
                  <p className="text-sm text-soft">{dateTime(x.at)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">No story about this company has been found. If people are excited, nobody has shown why.</p>
          )}
        </Section>
      </div>
      {r?.headlines?.length ? (
        <Section title="Which headlines drive the mood?" about="Picked by SentiSense. This app has not checked them.">
          <ul className="divide-y divide-rule">
            {r.headlines.map((h) => (
              <li key={h.title} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="min-w-0">{h.title}</span>
                {h.tone === null ? null : <MoodTag mood={moodFrom(h.tone)} />}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section
        title="Do insiders or members of Congress trade it?"
        about="Buying with their own money says more than selling. Reports from Congress can be 45 days late. None of this changes a score."
        aside={s.owners ? `Read ${dateTime(s.owners.at)}` : undefined}
      >
        {s.owners || s.filings.length ? (
          <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
            <div className="min-w-0">
              <h3 className="mb-1">People inside the company</h3>
              {s.owners?.insiders.length ? (
                <InsiderList list={s.owners.insiders} />
              ) : (
                <p className="text-sm text-soft">{s.owners ? "No trades reported in 90 days." : "Not read yet."}</p>
              )}
              {s.filings.length > 0 && (
                <>
                  <h3 className="mt-4 mb-1">Official forms this app read</h3>
                  <Filings list={s.filings} />
                </>
              )}
            </div>
            <div className="min-w-0">
              <h3 className="mb-1">Members of Congress</h3>
              {s.owners?.congress.length ? (
                <CongressList list={s.owners.congress} />
              ) : (
                <p className="text-sm text-soft">{s.owners ? "No trades reported in 180 days." : "Not read yet."}</p>
              )}
            </div>
          </div>
        ) : (
          <p className="text-sm text-soft">
            Not read yet. Two stocks get their turn each trading day: the ones you watch first, then the most talked about.{" "}
            <Link className="link" href="/trades">
              See the latest trades
            </Link>
          </p>
        )}
      </Section>
      <Section
        title="Read the posts yourself"
        about="Links to the newest posts and articles. They open on the original site. Anyone can write anything there, so treat them as claims, not facts."
        aside={s.linksAt ? `Collected ${ago(s.linksAt, now)}` : undefined}
      >
        {places.length ? (
          <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            {places.map((w) => (
              <div key={w} className="min-w-0">
                <h3 className="mb-1">{w}</h3>
                <ul className="divide-y divide-rule text-sm">
                  {s.links
                    .filter((l) => l.where === w)
                    .map((l) => (
                      <li key={l.url} className="flex items-center justify-between gap-3 py-2">
                        <span className="min-w-0 truncate">
                          <Out href={l.url}>
                            {l.by ?? `${w} post`}, {ago(l.at, now)}
                          </Out>
                        </span>
                        {l.tone && TONE[l.tone] ? <Tag tone={TONE[l.tone]!.tone}>{TONE[l.tone]!.label}</Tag> : null}
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-soft">No links collected. Each trading day the four stocks with the biggest jump in talk get them.</p>
        )}
      </Section>
      <Credit />
    </div>
  );
}
