import type { Metadata } from "next";
import Link from "next/link";
import { ago, dateTime } from "@/components/format";
import { StoryList, Top, Waiting } from "@/components/market";
import { Credit } from "@/components/talk";
import { Guide, Out, Section } from "@/components/ui";
import type { TopStory } from "@/providers/sentisense";
import { ready } from "@/server/db";
import { known, lists } from "@/server/market";
import { appNow } from "@/server/queries";
export const metadata: Metadata = { title: "Stories" };
export default async function Stories({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show: wanted } = await searchParams,
    sql = await ready(),
    now = await appNow(sql),
    l = await lists(sql, now, ["talk:stories", "market:summary"]),
    all = l["talk:stories"]?.value.list ?? [],
    summary = l["market:summary"]?.value,
    company = await known(
      sql,
      now,
      all.flatMap((s) => s.symbols),
    ),
    stages = (s: TopStory) => s.symbols.flatMap((x) => company.get(x)?.story?.stage ?? []),
    SHOW: [string, string, (s: TopStory) => boolean][] = [
      ["all", "All", () => true],
      ["news", "Company with confirmed news", (s) => stages(s).includes("confirmed")],
      ["good", "Good news", (s) => (s.tone ?? 0) > 0.15],
      ["bad", "Bad news", (s) => (s.tone ?? 0) < -0.15],
      ["market", "Whole market", (s) => !s.symbols.length],
    ],
    show = SHOW.find((s) => s[0] === wanted) ?? SHOW[0]!,
    list = all.filter(show[2]);
  return (
    <div className="space-y-6">
      <Top title="What are the big stories?">
        The headlines that the press and the crowd share most, from the last two days, most important first.{" "}
        {l["talk:stories"] ? `Read ${ago(l["talk:stories"].at, now)}.` : ""}
      </Top>
      <Guide
        items={[
          ["Left side", "The story, how it sounds, which companies it is about, and how many separate reports say the same."],
          ["Right side", "What this app found on its own about that company. It may be a different story, so open it before you connect the two."],
          ["Many reports are not proof", "Ten articles can all repeat one rumor. Only an original source, such as the company itself, settles it."],
          ["What not to do", "Do not trade on a headline. By the time it is a top story, the price has usually moved."],
        ]}
      />
      <Section title="Top stories" aside={`${list.length} of ${all.length}`}>
        {all.length ? (
          <>
            <nav aria-label="Filter stories" className="mb-2 flex flex-wrap gap-2">
              {SHOW.map(([key, label, test]) => (
                <Link
                  key={key}
                  href={key === "all" ? "/stories" : `/stories?show=${key}`}
                  scroll={false}
                  aria-current={key === show[0] ? "true" : undefined}
                  className="btn min-h-8 rounded-full aria-[current]:border-ink aria-[current]:bg-ink aria-[current]:text-canvas"
                >
                  {label} ({all.filter(test).length})
                </Link>
              ))}
            </nav>
            {list.length ? <StoryList list={list} company={company} now={now} check /> : <p className="py-3 text-sm text-soft">No story fits this filter.</p>}
          </>
        ) : (
          <Waiting when="Stories arrive four times each trading day, between 8 AM and 8 PM Eastern." />
        )}
      </Section>
      <Section
        title="The market in words"
        id="summary"
        aside={summary ? dateTime(summary.at) : null}
        about="Written by SentiSense’s computer. This app has not checked it."
      >
        {summary ? (
          <div className="max-w-prose space-y-5">
            <p className="text-lg leading-7">{summary.headline}</p>
            {summary.parts.map((p) => (
              <div key={p.title} className="space-y-1.5">
                <h3>{p.title}</h3>
                {p.lines.map((x) => (
                  <p key={x}>{x}</p>
                ))}
              </div>
            ))}
            {summary.sources.length > 0 && (
              <details className="text-sm">
                <summary>Its sources ({summary.sources.length})</summary>
                <ul className="mt-2 space-y-1">
                  {summary.sources.map((s) => (
                    <li key={s.url} className="break-all">
                      <Out href={s.url}>{s.url.replace(/^https?:\/\/(www\.)?/, "")}</Out>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ) : (
          <Waiting when="A new summary arrives twice each trading day." />
        )}
      </Section>
      <Credit />
    </div>
  );
}
