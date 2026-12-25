import Link from "next/link";
import { ActionForm } from "@/components/client";
import { dateTime, pct, STAGE, STATE, TIER, words } from "@/components/format";
import { Foreign, Mark, Out, Section, StageTag, StateTag } from "@/components/ui";
import { moved } from "@/components/card";
import { decodeFilter, encodeFilter, FAMILY, PRESETS, SECTORS, STAGES, STATES, TIERS, type Filter } from "@/domain/search";
import { addCalendar, addEvidence, alertMove, applyFilter, deleteSearch, runSearch, saveSearch, watch } from "@/server/actions";
import { ready } from "@/server/db";
import { appNow, search } from "@/server/queries";
const label = (k: string, v: string) => (k === "stage" ? STAGE[v]?.label : k === "state" ? STATE[v]?.label : k === "tier" ? TIER[v] : words(v)) ?? v;
function chips(f: Filter) {
  const out: { key: string; text: string; next: Filter }[] = [];
  for (const [k, v] of Object.entries(f) as [keyof Filter, any][]) {
    if (Array.isArray(v))
      for (const x of v) {
        const left = v.filter((y: string) => y !== x);
        out.push({ key: `${k}${x}`, text: label(k, x), next: { ...f, [k]: left.length ? left : undefined } });
      }
    else
      out.push({
        key: k,
        text:
          k === "text"
            ? `Text: ${v}`
            : k === "maxMove"
              ? `Moved under ${v * 100}%`
              : k === "minRoom"
                ? `Room of ${v * 100}% or more`
                : k === "since"
                  ? `Since ${v}`
                  : `Until ${v}`,
        next: { ...f, [k]: undefined },
      });
  }
  return out;
}
const Pick = ({ name, title, options, f }: { name: keyof Filter; title: string; options: readonly string[]; f: Filter }) => (
  <fieldset>
    <legend className="text-sm font-medium">{title}</legend>
    <div className="flex flex-wrap gap-x-4">
      {options.map((o) => (
        <label key={o} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" name={name} value={o} defaultChecked={(f[name] as string[] | undefined)?.includes(o)} />
          {label(name, o)}
        </label>
      ))}
    </div>
  </fieldset>
);
export default async function Search({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await searchParams,
    f = decodeFilter(p.f),
    sql = await ready(),
    now = await appNow(sql),
    any = Object.keys(f).length > 0;
  const [rows, saved, list] = await Promise.all([
    search(sql, now, f),
    sql`select id, name, filter from desk.saved_searches order by name`,
    sql`select w.instrument_id, w.bucket, w.reason, w.pinned, w.live_slot, w.alert_move::float, i.symbol, s.name, s.sector, i.security_type = 'adr' "foreign" from desk.watchlist w join desk.instruments i on i.id = w.instrument_id join desk.issuers s on s.id = i.issuer_id order by w.pinned desc, w.live_slot desc, w.priority desc`,
  ]);
  return (
    <div className="space-y-8">
      <div>
        <h1>Search</h1>
        <p className="mt-1 max-w-prose text-soft">
          Look through every story the app has stored. Type a company, a ticker or a plain question, or try an example below.
        </p>
        <form action={runSearch} className="mt-3 flex gap-2">
          <label className="sr-only" htmlFor="q">
            Search
          </label>
          <input id="q" name="q" className="field" defaultValue={f.text} placeholder="Company, ticker, phrase or question" />
          <button className="btn btn-main">Search</button>
        </form>
        <ul className="mt-3 flex flex-wrap gap-2 text-sm">
          {PRESETS.map((x) => (
            <li key={x}>
              <form action={runSearch}>
                <input type="hidden" name="q" value={x} />
                <button className="link text-left">{x}</button>
              </form>
            </li>
          ))}
          {saved.map((s) => (
            <li key={s.id} className="flex items-center gap-1">
              <Link className="link" href={`/search?f=${encodeFilter(s.filter)}`}>
                {s.name}
              </Link>
              <ActionForm action={deleteSearch}>
                <input type="hidden" name="id" value={s.id} />
                <button aria-label={`Remove saved search ${s.name}`} className="text-soft">
                  ✕
                </button>
              </ActionForm>
            </li>
          ))}
        </ul>
      </div>
      {p.m && (
        <p role="status" className="text-sm text-open">
          The local model read this question. Check the filters below.
        </p>
      )}
      {p.u && (
        <p role="status" className="text-sm text-open">
          Not understood and left out: {p.u.slice(0, 200)}
        </p>
      )}
      {any && (
        <div className="flex flex-wrap items-center gap-2">
          {chips(f).map((c) => (
            <Link key={c.key} href={`/search?f=${encodeFilter(c.next)}`} className="tag bg-raised">
              <span>{c.text}</span>
              <span aria-hidden="true">✕</span>
              <span className="sr-only">Remove filter</span>
            </Link>
          ))}
          <ActionForm action={saveSearch} className="flex flex-wrap gap-2">
            <input type="hidden" name="filter" value={JSON.stringify(f)} />
            <label className="sr-only" htmlFor="sn">
              Name
            </label>
            <input id="sn" name="name" className="field w-40" placeholder="Name this search" />
            <button className="btn">Save</button>
          </ActionForm>
        </div>
      )}
      <details>
        <summary className="text-sm font-medium">All filters</summary>
        <form action={applyFilter} className="mt-3 grid gap-3">
          <input type="hidden" name="text" value={f.text ?? ""} />
          <Pick name="stage" title="Claim" options={STAGES} f={f} />
          <Pick name="state" title="Decision" options={STATES} f={f} />
          <Pick name="family" title="Event" options={FAMILY} f={f} />
          <Pick name="tier" title="Source" options={TIERS} f={f} />
          <Pick name="sector" title="Industry" options={SECTORS} f={f} />
          <div className="flex flex-wrap gap-3">
            {(
              [
                ["since", "From", "date", f.since],
                ["until", "To", "date", f.until],
                ["maxMove", "Moved under %", "number", f.maxMove !== undefined ? f.maxMove * 100 : ""],
                ["minRoom", "Room over %", "number", f.minRoom !== undefined ? f.minRoom * 100 : ""],
              ] as const
            ).map(([n, l, t, v]) => (
              <label key={n} className="text-sm">
                {l}
                <input name={n} type={t} step="any" min={t === "number" ? 0 : undefined} defaultValue={v} className="field" />
              </label>
            ))}
          </div>
          <button className="btn justify-self-start">Apply filters</button>
        </form>
      </details>
      <Section
        title={any ? "Results" : "Latest developments"}
        about="The first label is what the app decided. The second is how sure the news is. The percentage is how far the price has moved since the news."
        aside={`${rows.length}${rows.length === 60 ? " shown, narrow the search for more" : ""}`}
      >
        {rows.length ? (
          <ol className="divide-y">
            {rows.map((c) => (
              <li key={c.event_id} className="py-3">
                <p>
                  <Link className="link font-medium" href={`/event/${c.event_id}`}>
                    {c.symbol}: {c.title}
                  </Link>{" "}
                  {c.foreign && <Foreign />}
                </p>
                {c.passage && (
                  <p className="mt-0.5 max-w-prose text-sm">
                    <Mark text={c.passage} />
                  </p>
                )}
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
                  <StateTag state={c.state} />
                  <StageTag stage={c.stage} />
                  <span>{moved(c) === null ? "Move unavailable" : `${pct(moved(c))} since release`}</span>
                  <span>{dateTime(c.last_material_at)}</span>
                  <Out href={c.url}>{c.source}</Out>
                </p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-soft">
            Nothing stored matches. Remove a filter, or check in Settings which sources are connected.
            {/^\$?[a-z][a-z.]{0,5}$/i.test(f.text?.trim() ?? "") ? (
              <>
                {" "}
                <Link className="link" href={`/talk/${encodeURIComponent(f.text!.trim().replace("$", "").toUpperCase())}`} prefetch={false}>
                  See what people say about {f.text!.trim().replace("$", "").toUpperCase()}
                </Link>
              </>
            ) : null}
          </p>
        )}
      </Section>
      <Section
        title="Watchlist"
        about="Stocks the app follows more closely. Pin one to keep it here, or ask for an alert when it moves by a percentage you choose. 5 is a sensible start. Both also give it live prices, for up to 20 stocks at a time."
        aside={`${list.length} names, ${list.filter((w) => w.live_slot).length} with live prices`}
      >
        {list.length ? (
          <div className="max-h-[32rem] overflow-auto" tabIndex={0} role="region" aria-label="Watchlist table">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Why</th>
                  <th>Alert at % move</th>
                  <th>Pin</th>
                </tr>
              </thead>
              <tbody>
                {list.map((w) => (
                  <tr key={w.instrument_id}>
                    <td>
                      <strong className="font-medium">{w.symbol}</strong> {w.name} {w.foreign && <Foreign />}
                      <span className="block text-soft">
                        {w.sector ?? "Sector unknown"}
                        {w.live_slot ? ", live prices" : w.alert_move ? ", no live prices yet, so the alert cannot go off" : ""}
                      </span>
                    </td>
                    <td className="min-w-48">{w.reason}</td>
                    <td>
                      <ActionForm action={alertMove} className="flex gap-1">
                        <input type="hidden" name="instrument" value={w.instrument_id} />
                        <input
                          name="move"
                          aria-label={`Alert percentage for ${w.symbol}`}
                          type="number"
                          step="any"
                          min="0"
                          max="100"
                          defaultValue={w.alert_move ? w.alert_move * 100 : ""}
                          className="field w-20"
                        />
                        <button className="btn">Set</button>
                      </ActionForm>
                    </td>
                    <td>
                      <ActionForm action={watch}>
                        <input type="hidden" name="instrument" value={w.instrument_id} />
                        <input type="hidden" name="on" value={w.pinned ? "0" : "1"} />
                        <button className="btn" aria-label={`${w.pinned ? "Unpin" : "Pin"} ${w.symbol}`}>
                          {w.pinned ? "Unpin" : "Pin"}
                        </button>
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-soft">The watchlist fills once prices and developments arrive.</p>
        )}
      </Section>
      <div className="grid gap-8 md:grid-cols-2">
        <Section
          title="Add a public link"
          id="add"
          about="Found a story the app missed? Add it. Your links are treated as unproven until a better source agrees."
        >
          <ActionForm action={addEvidence} className="grid gap-2">
            <label className="text-sm">
              Ticker
              <input name="symbol" required defaultValue={p.add} className="field" />
            </label>
            <label className="text-sm">
              Headline
              <input name="title" required className="field" />
            </label>
            <label className="text-sm">
              Link. It is saved, never opened by the app
              <input name="url" type="url" required className="field" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-sm">
                Published
                <input name="day" type="date" className="field" />
              </label>
              <label className="text-sm">
                Time, Eastern
                <input name="time" type="time" className="field" />
              </label>
            </div>
            <label className="text-sm">
              Notes
              <textarea name="notes" rows={2} className="field" />
            </label>
            <button className="btn justify-self-start">Add evidence</button>
          </ActionForm>
        </Section>
        <Section title="Add a dated event" about="A day when news is expected, such as an earnings report or a court ruling.">
          <ActionForm action={addCalendar} className="grid gap-2">
            <label className="text-sm">
              Ticker
              <input name="symbol" required className="field" />
            </label>
            <label className="text-sm">
              What happens
              <input name="title" required className="field" />
            </label>
            <label className="text-sm">
              Date
              <input name="day" type="date" required className="field" />
            </label>
            <label className="text-sm">
              Source link
              <input name="url" type="url" required className="field" />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="binary" />
              The price could gap either way
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="projected" />
              The date is projected
            </label>
            <button className="btn justify-self-start">Add event</button>
          </ActionForm>
        </Section>
      </div>
    </div>
  );
}
