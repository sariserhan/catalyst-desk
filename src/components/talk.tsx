import Link from "next/link";
import { drift, moodOf, type Count, type Mood } from "@/domain/talk";
import type { Story, TalkRow } from "@/server/talk";
import { Tag } from "./ui";
export const MOOD: Record<Mood, { label: string; tone: "good" | "open" | "bad" | "plain" }> = {
  hopeful: { label: "Mostly hopeful", tone: "good" },
  worried: { label: "Mostly worried", tone: "bad" },
  mixed: { label: "Mixed", tone: "plain" },
};
export const MoodTag = ({ mood }: { mood: Mood | null }) => (mood ? <Tag tone={MOOD[mood].tone}>{MOOD[mood].label}</Tag> : <Tag>Mood not read yet</Tag>);
const REASON: Record<string, { label: string; tone: "good" | "open" | "bad" }> = {
  confirmed: { label: "Real news found", tone: "good" },
  reported: { label: "In the press, not confirmed", tone: "open" },
  unverified: { label: "Only a rumor so far", tone: "open" },
  disputed: { label: "Sources disagree", tone: "bad" },
  denied: { label: "Denied", tone: "bad" },
};
/** Whether this app's own checking found something behind the talk. It cannot prove that the news caused the talk. */
export const Reason = ({ story, short }: { story: Story | null; short?: boolean }) =>
  story ? (
    <div className="min-w-0 space-y-1">
      <Tag tone={REASON[story.stage]?.tone}>{REASON[story.stage]?.label ?? story.stage}</Tag>
      <Link href={`/event/${story.id}`} prefetch={false} className={`link block text-sm ${short ? "truncate" : ""}`}>
        {story.title}
      </Link>
    </div>
  ) : (
    <div className="space-y-1">
      <Tag tone="open">No confirmed reason found</Tag>
      {short ? null : <p className="text-sm text-soft">People are talking, but this app has found no news to explain it.</p>}
    </div>
  );
export const timesText = (x: number) => (x >= 10 ? `${Math.round(x)}×` : `${x.toFixed(1)}×`);
const before = (c: Count) =>
  c.before === null ? "no earlier count to compare with" : c.basis === "average" ? `usually about ${c.before}` : `${c.before} a day earlier`;
export const CountLines = ({ onReddit, everywhere }: { onReddit: Count | null; everywhere: Count | null }) => (
  <ul className="text-sm text-soft">
    {everywhere && (
      <li>
        <span className="font-medium text-ink">{everywhere.now}</span> mentions in a day, {before(everywhere)}
      </li>
    )}
    {onReddit && (
      <li>
        <span className="font-medium text-ink">{onReddit.now}</span> on Reddit in 24 hours, {before(onReddit)}
      </li>
    )}
  </ul>
);
const COLOR: Record<string, string> = { News: "var(--s1)", Reddit: "var(--s2)", X: "var(--s3)", YouTube: "var(--s4)" };
// Inline styles are blocked by the page's security policy, so sizes and colors are set as SVG attributes.
export const Dot = ({ color }: { color: string }) => (
  <svg viewBox="0 0 8 8" className="size-2 shrink-0" aria-hidden="true">
    <rect width="8" height="8" rx="2" fill={color} />
  </svg>
);
/** A share of 100 as a plain bar. The number is always written beside it. */
export const Level = ({ value }: { value: number }) => (
  <svg className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-raised" aria-hidden="true">
    <rect width={`${Math.max(0, Math.min(100, value))}%`} height="100%" rx="3" fill="var(--s1)" />
  </svg>
);
/** Where a value sits between panic and greed. */
export const Meter = ({ value }: { value: number }) => (
  <svg className="mt-4 mb-1 block h-4 w-full overflow-visible" aria-hidden="true">
    <rect y="4" width="100%" height="8" rx="4" fill="var(--raised)" />
    <rect x="50%" y="4" width="1" height="8" fill="var(--soft)" />
    <circle cx={`${Math.max(0, Math.min(100, value))}%`} cy="8" r="7" fill={value >= 50 ? "var(--s1)" : "var(--s2)"} stroke="var(--canvas)" strokeWidth="2" />
  </svg>
);
/** One bar split by place. Colors belong to a place and never move, and every place is also named with its share. */
export function Where({ shares }: { shares: TalkRow["shares"] }) {
  const all = (shares ?? []).filter((s) => s.share > 0).sort((a, b) => b.share - a.share);
  if (!all.length) return <p className="text-sm text-soft">Only counted on Reddit so far.</p>;
  const total = all.reduce((n, s) => n + s.share, 0),
    parts = all.map((s, i) => ({ ...s, from: (all.slice(0, i).reduce((n, x) => n + x.share, 0) / total) * 100, size: (s.share / total) * 100 }));
  return (
    <div>
      <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="block h-2.5 w-full overflow-hidden rounded" aria-hidden="true">
        {parts.map((s) => (
          <rect key={s.where} x={s.from} width={Math.max(0.5, s.size - 0.7)} height="10" fill={COLOR[s.where] ?? "var(--soft)"}>
            <title>{`${s.where} ${s.share}%`}</title>
          </rect>
        ))}
      </svg>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-soft">
        {all.map((s) => (
          <li key={s.where} className="flex items-center gap-1">
            <Dot color={COLOR[s.where] ?? "var(--soft)"} />
            {s.where} {s.share}%
          </li>
        ))}
      </ul>
    </div>
  );
}
/** One bar per day. Up and blue is hopeful, down and orange is worried, so direction never depends on color alone. */
export function MoodBars({
  scores,
  label,
  names,
  tall,
  middle = 0,
}: {
  scores: (number | null)[];
  label: string;
  names?: string[];
  tall?: boolean;
  middle?: number;
}) {
  const H = tall ? 150 : 48,
    W = Math.max(scores.length, 20) * 12,
    top = Math.max(30, ...scores.map((x) => Math.abs((x ?? middle) - middle))),
    y = H / 2;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className={`block w-full ${tall ? "h-40" : "h-12"}`} preserveAspectRatio="none">
      {scores.map((x, i) => {
        if (x === null) return null;
        const v = x - middle,
          h = Math.max(1.5, (Math.abs(v) / top) * (y - 2)),
          ago = scores.length - 1 - i;
        return (
          <g key={i} className="group">
            <title>{`${names?.[i] ?? (ago ? `${ago} reading${ago > 1 ? "s" : ""} before the newest` : "Newest reading")}: ${x}, ${Math.abs(v) < 5 ? "about neutral" : v > 0 ? "hopeful" : "worried"}`}</title>
            <rect x={i * 12} y="0" width="12" height={H} fill="transparent" />
            <rect
              x={i * 12 + 1.5}
              y={v >= 0 ? y - h : y}
              width="9"
              height={h}
              rx="1.5"
              fill={v >= 0 ? "var(--s1)" : "var(--s2)"}
              className="group-hover:opacity-70"
            />
          </g>
        );
      })}
      <line x1="0" x2={W} y1={y} y2={y} stroke="var(--soft)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
export const driftText = (scores: (number | null)[] | null) => {
  const d = drift(scores ?? []);
  return !d
    ? null
    : d.way === "flat"
      ? "About the same as earlier this month"
      : d.way === "up"
        ? "More hopeful this week than earlier this month"
        : "More worried this week than earlier this month";
};
export function MoodCell({ row }: { row: Pick<TalkRow, "symbol" | "tone" | "scores"> }) {
  const mood = moodOf(row.tone),
    change = driftText(row.scores);
  return (
    <div className="space-y-1.5">
      <MoodTag mood={mood} />
      {row.scores?.some((x) => x !== null) ? (
        <MoodBars
          scores={row.scores}
          label={`${row.symbol}: mood on each of the last ${row.scores.length} readings. ${mood ? MOOD[mood].label : ""}. ${change ?? ""}`}
        />
      ) : null}
      {change && <p className="text-xs text-soft">{change}</p>}
    </div>
  );
}
export const MoodKey = () => (
  <p className="flex flex-wrap gap-x-4 text-xs text-soft">
    <span className="flex items-center gap-1">
      <Dot color="var(--s1)" />
      Above the line: hopeful
    </span>
    <span className="flex items-center gap-1">
      <Dot color="var(--s2)" />
      Below the line: worried
    </span>
    <span>Oldest on the left, newest on the right</span>
  </p>
);
export const Credit = () => (
  <p className="text-xs text-soft">
    Mood, mentions, stories, posts, options, and insider, Congress and large investors’ trades by{" "}
    <a className="link" href="https://sentisense.ai" target="_blank" rel="noopener noreferrer">
      SentiSense
    </a>
    , Reddit counts by{" "}
    <a className="link" href="https://apewisdom.io" target="_blank" rel="noopener noreferrer">
      ApeWisdom
    </a>
    . The check for a real reason is this app’s own. Sentiment data and analytics provided by SentiSense are for informational purposes only. Do not base a
    trade on them alone.
  </p>
);
