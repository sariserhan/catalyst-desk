import Link from "next/link";
import { ActionForm } from "@/components/client";
import { dateTime, usd, words } from "@/components/format";
import { Held } from "@/components/held";
import { Facts, Section, Tag } from "@/components/ui";
import { ack, manualClose, manualOpen, paperCancel, paperClose, reviewNote } from "@/server/actions";
import { ready } from "@/server/db";
import { appNow, position, quote } from "@/server/queries";
export default async function Position() {
  const sql = await ready(),
    now = await appNow(sql),
    p = await position(sql);
  const [q, reviews, alerts, past, acct] = await Promise.all([
    p ? quote(sql, p.instrument_id, now) : null,
    p ? sql`select kind, state, reasons, note, at from desk.position_reviews where position_id = ${p.id} order by id desc limit 30` : [],
    sql`select a.*, p.kind pkind from desk.alerts a left join desk.positions p on p.id = a.position_id order by a.acked_at is not null, case a.severity when 'urgent' then 0 when 'notice' then 1 else 2 end, a.id desc limit 40`,
    sql`select p.id, i.symbol, p.kind, p.status, p.shares, p.entry_price::float entry, p.exit_price::float exit, p.exit_reason, p.exit_note, p.realized::float pnl, coalesce(p.exit_at, p.created_at) at from desk.positions p join desk.instruments i on i.id = p.instrument_id where p.account_id = 'owner' and p.status in ('closed','cancelled') order by p.id desc limit 30`,
    sql`select cash::float from desk.accounts where id = 'owner'`,
  ]);
  const unread = alerts.filter((a) => !a.acked_at);
  return (
    <div className="space-y-8">
      <div>
        <h1>Position and alerts</h1>
        <p className="mt-1 max-w-prose text-soft">
          The stock you hold now, for practice or recorded by you, and messages about anything that changed. The app follows one position at a time.
        </p>
      </div>
      {p ? (
        <>
          <Held p={p} q={q} now={now} />
          <Section title="Plan" about="What you decided before buying. Stick to it: the get-out price protects you from hoping too long.">
            {p.plan?.target ? (
              <Facts
                items={[
                  [
                    "Thesis",
                    p.event_id ? (
                      <Link key="t" className="link" href={`/event/${p.event_id}`}>
                        {p.thesis}
                      </Link>
                    ) : (
                      p.thesis
                    ),
                  ],
                  ["Most you planned to lose", usd(p.plan.netRisk)],
                  ["Get out if it falls to", usd(p.plan.stop)],
                  ["Take profit at", usd(p.plan.target)],
                  ["Entered", p.entry_at ? dateTime(p.entry_at) : "Not filled"],
                ]}
              />
            ) : (
              <Facts
                items={[
                  ["Thesis", p.thesis],
                  ["Get out if it falls to", p.plan?.stop ? usd(p.plan.stop) : "Not set"],
                  ["Entered", dateTime(p.entry_at)],
                ]}
              />
            )}
          </Section>
          {reviews.length > 0 && (
            <Section title="Reviews">
              <ol className="space-y-2 text-sm">
                {reviews.map((r, i) => (
                  <li key={i}>
                    <span className="text-soft">{dateTime(r.at)}</span> {r.note ?? r.reasons.join("; ")}
                  </li>
                ))}
              </ol>
            </Section>
          )}
          <div className="grid gap-8 md:grid-cols-2">
            {p.status === "pending" ? (
              <Section title="Cancel">
                <ActionForm action={paperCancel}>
                  <input type="hidden" name="position" value={p.id} />
                  <button className="btn">Cancel this request</button>
                </ActionForm>
              </Section>
            ) : p.kind === "manual" ? (
              <Section title="Record your exit">
                <ActionForm action={manualClose} className="grid gap-2">
                  <input type="hidden" name="position" value={p.id} />
                  <label className="text-sm">
                    Exit price
                    <input name="price" type="number" step="any" min="0" required className="field" />
                  </label>
                  <label className="text-sm">
                    What did you learn?
                    <textarea name="note" rows={2} className="field" />
                  </label>
                  <button className="btn justify-self-start">Record exit</button>
                </ActionForm>
              </Section>
            ) : (
              <Section title="Close paper position">
                <ActionForm action={paperClose} className="grid gap-2" confirm="Close this paper position at the current bid?">
                  <input type="hidden" name="position" value={p.id} />
                  <label className="text-sm">
                    Why now, and what did you learn?
                    <textarea name="note" rows={2} className="field" />
                  </label>
                  <button className="btn btn-main justify-self-start">Close position</button>
                </ActionForm>
              </Section>
            )}
            <Section title="Add a review note">
              <ActionForm action={reviewNote} className="grid gap-2">
                <input type="hidden" name="position" value={p.id} />
                <label className="text-sm">
                  Note
                  <textarea name="note" rows={2} required className="field" />
                </label>
                <button className="btn justify-self-start">Save note</button>
              </ActionForm>
            </Section>
          </div>
        </>
      ) : (
        <p>
          No open position. Paper cash: {usd(acct[0]?.cash)}.{" "}
          <Link className="link" href="/today">
            See today&rsquo;s lead
          </Link>
        </p>
      )}
      <Section
        title="Alerts"
        about="Urgent means look today. Notice means something changed. Info is only for reading."
        aside={
          unread.length ? (
            <ActionForm action={ack}>
              <button className="link" name="alert" value="all">
                Mark all read
              </button>
            </ActionForm>
          ) : (
            "All read"
          )
        }
      >
        {alerts.length ? (
          <ul className="divide-y text-sm">
            {alerts.map((a) => (
              <li key={a.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2 ${a.acked_at ? "text-soft" : ""}`}>
                <Tag tone={a.severity === "urgent" ? "bad" : a.severity === "notice" ? "open" : "plain"}>{words(a.severity)}</Tag>
                <span className="min-w-0 flex-1">
                  {a.event_id ? (
                    <Link className="link" href={`/event/${a.event_id}`}>
                      {a.title}
                    </Link>
                  ) : (
                    a.title
                  )}
                  {a.body !== a.title && !a.title.endsWith(a.body) && <span className="block text-soft">{a.body}</span>}
                </span>
                <span className="text-soft">
                  {dateTime(a.last_at)}
                  {a.repeats > 1 ? `, seen ${a.repeats} times` : ""}
                </span>
                {!a.acked_at && (
                  <ActionForm action={ack}>
                    <button className="btn" name="alert" value={a.id} aria-label={`Mark read: ${a.title}`}>
                      Mark read
                    </button>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-soft">No alerts yet.</p>
        )}
      </Section>
      <Section
        title="Journal"
        about="Every finished trade, with what you paid, what you got and why it ended. Read it every few weeks and look for mistakes you repeat."
      >
        {past.length ? (
          <div className="scroll" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Trade</th>
                  <th>Entry</th>
                  <th>Exit</th>
                  <th>Result</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {past.map((t) => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap">{dateTime(t.at)}</td>
                    <td>
                      {t.shares} {t.symbol}
                      {t.kind === "manual" ? " (yours)" : ""}
                    </td>
                    <td>{t.entry ? usd(t.entry) : "–"}</td>
                    <td>{t.exit ? usd(t.exit) : "–"}</td>
                    <td>{t.pnl === null ? "Not filled" : usd(t.pnl)}</td>
                    <td>
                      {words(t.exit_reason ?? "")}
                      {t.exit_note && <span className="block text-soft">{t.exit_note}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-soft">Closed trades appear here.</p>
        )}
      </Section>
      {!p && (
        <Section title="Track a position held elsewhere" about="Already own a stock at a broker? Record it here and the app will warn you about news on it.">
          <ActionForm action={manualOpen} className="grid max-w-xl grid-cols-2 gap-2">
            <label className="text-sm">
              Ticker
              <input name="symbol" required className="field" />
            </label>
            <label className="text-sm">
              Shares
              <input name="shares" type="number" min="1" required className="field" />
            </label>
            <label className="text-sm">
              Fill price
              <input name="price" type="number" step="any" min="0" required className="field" />
            </label>
            <label className="text-sm">
              Exit if it falls to
              <input name="stop" type="number" step="any" min="0" className="field" />
            </label>
            <label className="text-sm">
              Entry date
              <input name="day" type="date" required className="field" />
            </label>
            <label className="text-sm">
              Entry time, Eastern
              <input name="time" type="time" required className="field" />
            </label>
            <label className="col-span-2 text-sm">
              Why you own it
              <textarea name="thesis" required rows={2} className="field" />
            </label>
            <button className="btn justify-self-start">Record position</button>
          </ActionForm>
          <p className="mt-2 text-sm text-soft">Private notes only. This app cannot place orders. It is kept out of simulated results.</p>
        </Section>
      )}
    </div>
  );
}
