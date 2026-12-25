import type { Doc, SectionName } from "@/domain/grounding";
import type { Stored } from "@/runner/analyst";
import { requestAnalysis } from "@/server/actions";
import { ActionForm } from "./client";
import { dateTime } from "./format";
import { Section, StageTag, Tag } from "./ui";
const PARTS: [SectionName, string, string][] = [
  ["summary", "What the documents say", ""],
  ["bull", "Case for", "Nothing that passed the checks."],
  ["bear", "Case against", "Nothing that passed the checks. That is not a sign of safety."],
  ["explanation", "Why the app decided this", ""],
];
/** Every status shown here comes from the app's rules. The model supplies sentences and the quotations behind them. */
export function LocalAnalysis({ written, docs, event }: { written: Stored | null; docs: Map<string, Doc>; event: string }) {
  const kept = written?.status === "ok" ? written.body : null,
    body = kept && !written!.explains ? { ...kept, explanation: [] } : kept;
  return (
    <Section
      title="Local analysis"
      about="A summary written by the AI model on your own computer, with the sentence each point is based on."
      aside={body ? `Written by ${written!.model}, ${dateTime(written!.at)}` : undefined}
    >
      <p className="mb-3 max-w-prose text-sm text-soft">
        Wording only. The labels, scores and decision come from the app&rsquo;s rules, and nothing here can change them.
      </p>
      {body ? (
        <div className="grid gap-6 md:grid-cols-2">
          {PARTS.filter(([k, , none]) => body[k].length || none).map(([k, title, none]) => (
            <div key={k}>
              <h3>{title}</h3>
              {body[k].length ? (
                <ul className="mt-1.5 space-y-3 text-sm">
                  {body[k].map((p) => {
                    const d = docs.get(p.evidence);
                    return (
                      <li key={p.text}>
                        <p>{p.text}</p>
                        <blockquote className="mt-1 border-l-2 pl-3 text-soft">&ldquo;{p.quote}&rdquo;</blockquote>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-soft">
                          {!d || d.standing === "rules" ? <Tag>App rules</Tag> : <StageTag stage={d.standing} />}
                          {d && d.standing !== "rules" && <span>{d.title.length > 90 ? `${d.title.slice(0, 90)}…` : d.title}</span>}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-1.5 text-sm text-soft">{none}</p>
              )}
            </div>
          ))}
        </div>
      ) : (
        <>
          <p className="mb-2 text-sm">
            {written
              ? `The rules-based explanation above is used instead: ${written.reason}.`
              : "Not written yet for this evidence. The rules-based explanation above is complete without it."}
          </p>
          <ActionForm action={requestAnalysis}>
            <input type="hidden" name="event" value={event} />
            <button className="btn">{written ? "Try again" : "Write it next"}</button>
          </ActionForm>
        </>
      )}
      {body && !written!.explains && (
        <p className="mt-3 text-sm text-soft">
          The decision has changed since this was written, so its explanation is left out. The rules-based one above is current.
        </p>
      )}
      {!!written?.dropped.length && (
        <p className="mt-3 text-sm text-soft">
          {written.dropped.length === 1 ? "1 point was" : `${written.dropped.length} points were`} refused by the checks and left out.
        </p>
      )}
    </Section>
  );
}
