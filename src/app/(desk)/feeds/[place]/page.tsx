import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ago } from "@/components/format";
import { NewsList, Symbols, Top, Waiting } from "@/components/market";
import { Credit } from "@/components/talk";
import { Guide, Out, Section, Tag } from "@/components/ui";
import type { Post } from "@/providers/sentisense";
import { ready } from "@/server/db";
import { headlines, known, lists, type Known } from "@/server/market";
import { appNow } from "@/server/queries";
const PLACES = {
  news: ["News", "Headlines this app collected itself, for companies it could name with certainty."],
  x: ["X", "The newest posts on X that name a listed company."],
  reddit: ["Reddit", "The newest Reddit posts that name a listed company."],
  substack: ["Substack", "Newsletters from the last three days that name a listed company."],
  youtube: ["YouTube", "The newest videos that name a listed company."],
  bluesky: ["Bluesky", "Public posts about companies this app follows."],
} as const;
type Place = keyof typeof PLACES;
const isPlace = (x: string): x is Place => Object.hasOwn(PLACES, x);
type Props = { params: Promise<{ place: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { place } = await params;
  return { title: isPlace(place) ? `${PLACES[place][0]} feed` : "Feed" };
}
const TONE = { positive: ["good", "Hopeful"], negative: ["bad", "Worried"], neutral: ["plain", "Mixed"] } as const;
const VERB: Record<string, string> = { youtube: "Watch the video", substack: "Read the newsletter" };
const Posts = ({ list, place, company, now }: { list: Post[]; place: Place; company: Known; now: Date }) => (
  <ul className="divide-y divide-rule">
    {list.map((p) => {
      const tone = TONE[p.tone as keyof typeof TONE],
        names = p.symbols.flatMap((s) => company.get(s)?.name ?? []);
      return (
        <li key={p.url} className="grid gap-x-6 gap-y-1.5 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Symbols list={p.symbols} company={company} />
              {names.length > 0 && <span className="min-w-0 truncate text-sm text-soft">{names.slice(0, 2).join(", ")}</span>}
              {tone && <Tag tone={tone[0]}>{tone[1]}</Tag>}
            </p>
            <p className="mt-0.5 text-sm text-soft">
              {[p.by, ago(p.at, now), p.topics.length ? `also about ${p.topics.join(", ")}` : ""].filter(Boolean).join(" · ")}
            </p>
          </div>
          <span className="text-sm">
            <Out href={p.url}>{VERB[place] ?? "Open the post"}</Out>
          </span>
        </li>
      );
    })}
  </ul>
);
export default async function Feed({ params }: Props) {
  const { place } = await params;
  if (!isPlace(place)) notFound();
  const [name, about] = PLACES[place],
    sql = await ready(),
    now = await appNow(sql),
    own = place === "news" || place === "bluesky",
    news = own ? await headlines(sql, now, place) : [],
    kept = place === "news" || place === "bluesky" ? undefined : (await lists(sql, now, [`feed:${place}`]))[`feed:${place}`],
    posts = kept?.value ?? [],
    company = await known(
      sql,
      now,
      posts.flatMap((p) => p.symbols),
    ),
    count = new Map<string, number>();
  for (const s of own ? news.flatMap((n) => n.symbols) : posts.flatMap((p) => p.symbols)) count.set(s, (count.get(s) ?? 0) + 1);
  const most = [...count]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8);
  return (
    <div className="space-y-6">
      <Top title={`Newest from ${name}`}>
        {about} {kept ? `Read ${ago(kept.at, now)}.` : ""}
      </Top>
      <nav aria-label="Feeds" className="flex flex-wrap gap-2">
        {Object.entries(PLACES).map(([key, [label]]) => (
          <Link
            key={key}
            href={`/feeds/${key}`}
            aria-current={key === place ? "page" : undefined}
            className="btn min-h-8 rounded-full aria-[current]:border-ink aria-[current]:bg-ink aria-[current]:text-canvas"
          >
            {label}
          </Link>
        ))}
      </nav>
      <Guide
        items={
          own
            ? [
                ["The green or orange label", "This app has a checked story about the company. It may not be the same one as the headline, so open it to see."],
                ["No label", "This app has found nothing worth following about that company this week."],
              ]
            : [
                [
                  "Why there is no text",
                  `The free service tells which companies a post is about and how it sounds, but not what it says. The link opens ${name} itself.`,
                ],
                ["How to read the mood", "A computer guesses it from the words. It often misses jokes and sarcasm."],
                ["Anybody can post", "People also post to push up a price they want to sell at. Treat everything here as a rumor."],
                ["What this app does with it", "Nothing here counts as proof, and it never changes a score."],
              ]
        }
      />
      {most.length > 0 && (
        <Section title="Named most in this list">
          <p className="flex flex-wrap gap-x-5 gap-y-1">
            {most.map(([s, n]) => (
              <span key={s}>
                <Link className="link font-semibold" href={`/talk/${encodeURIComponent(s)}`} prefetch={false}>
                  {s}
                </Link>{" "}
                <span className="text-sm text-soft">{n} times</span>
              </span>
            ))}
          </p>
        </Section>
      )}
      <Section title={place === "news" ? "Headlines" : "Posts"} aside={own ? `${news.length}` : `${posts.length}`}>
        {own ? (
          news.length ? (
            <NewsList list={news} now={now} />
          ) : (
            <p className="text-sm text-soft">Nothing in the last five days.</p>
          )
        ) : posts.length ? (
          <Posts list={posts} place={place} company={company} now={now} />
        ) : (
          <Waiting when="This list arrives on trading days, between 9 AM and 6 PM Eastern." />
        )}
      </Section>
      {own ? null : <Credit />}
    </div>
  );
}
