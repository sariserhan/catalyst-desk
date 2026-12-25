import type { ReactNode } from "react";
import { STAGE, STATE, type Tone } from "./format";
const TONE: Record<Tone, string> = {
    good: "bg-good-wash text-good",
    open: "bg-open-wash text-open",
    bad: "bg-bad-wash text-bad",
    plain: "bg-raised text-soft",
  },
  MARK: Record<Tone, string> = { good: "✓", open: "?", bad: "✕", plain: "–" };
export const Tag = ({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`tag ${TONE[tone]}`}>
    <span aria-hidden="true">{MARK[tone]}</span>
    {children}
  </span>
);
export const StateTag = ({ state }: { state: string }) => <Tag tone={STATE[state]?.tone}>{STATE[state]?.label ?? state}</Tag>;
export const StageTag = ({ stage }: { stage: string }) => <Tag tone={STAGE[stage]?.tone}>{STAGE[stage]?.label ?? stage}</Tag>;
export const Foreign = () => <Tag>Foreign company</Tag>;
/** What is different about a foreign company, for someone new to it. */
export const FOREIGN =
  "This is a foreign company. What trades here is a US version of its shares. Its home market trades while the US is closed, so the price can jump overnight, past the point where you planned to get out. It also files fewer reports in the US, so there may be less official proof of news.";
/** `about` says in one or two plain sentences what the section is for. */
export const Section = ({ title, children, aside, id, about }: { title: string; children: ReactNode; aside?: ReactNode; id?: string; about?: ReactNode }) => (
  <section id={id} className="card scroll-mt-4" aria-label={title}>
    <div className={`flex flex-wrap items-baseline justify-between gap-2 ${about ? "mb-1" : "mb-3"}`}>
      <h2>{title}</h2>
      {aside && <div className="text-sm text-soft">{aside}</div>}
    </div>
    {about && <p className="mb-4 max-w-prose text-sm text-soft">{about}</p>}
    {children}
  </section>
);
/** Explains a chart or table to someone new to trading. */
export const Guide = ({ title = "How to read this", items, open, side }: { title?: string; items: [string, ReactNode][]; open?: boolean; side?: boolean }) => (
  <details open={open} className="note">
    <summary className="font-semibold">{title}</summary>
    <dl className={`mt-3 grid gap-x-8 gap-y-3 md:grid-cols-2 ${side ? "@5xl:grid-cols-1" : ""}`}>
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="font-medium">{k}</dt>
          <dd className="text-soft">{v}</dd>
        </div>
      ))}
    </dl>
  </details>
);
export const Points = ({ items, tone, empty }: { items: string[]; tone: Tone; empty: string }) =>
  items.length ? (
    <ul className="space-y-1.5 text-sm">
      {items.map((x) => (
        <li key={x} className="flex gap-2">
          <span aria-hidden="true" className={tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-open"}>
            {MARK[tone]}
          </span>
          <span>{x}</span>
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-sm text-soft">{empty}</p>
  );
export const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
    {items.map(([k, v]) => (
      <div key={k} className="contents">
        <dt className="text-soft">{k}</dt>
        <dd className="min-w-0 break-words">{v}</dd>
      </div>
    ))}
  </dl>
);
export const Out = ({ href, children }: { href: string | null; children: ReactNode }) =>
  href && /^https?:\/\//.test(href) ? (
    <a className="link" href={href} target="_blank" rel="noopener noreferrer nofollow">
      {children}
    </a>
  ) : (
    <>{children}</>
  );
export const Mark = ({ text }: { text: string }) => (
  <>
    {text.split(/⟦|⟧/).map((x, i) =>
      i % 2 ? (
        <mark key={i} className="bg-open-wash text-ink">
          {x}
        </mark>
      ) : (
        x
      ),
    )}
  </>
);
