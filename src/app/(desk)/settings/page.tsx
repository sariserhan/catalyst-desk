import { ActionForm, AskNotify } from "@/components/client";
import { ago, dateTime, plainDay, words } from "@/components/format";
import { Facts, Out, Section, Tag } from "@/components/ui";
import { DEFAULTS } from "@/domain/config";
import { etDate } from "@/domain/time";
import { currentConfig } from "@/engine/evaluate";
import { ADAPTERS, databaseMb } from "@/runner/tick";
import { SECTORS } from "@/domain/search";
import {
  addAccount,
  addFeed,
  cancelCalendar,
  connectorControl,
  importCsv,
  importEvents,
  preferences,
  removeAccount,
  removeFeed,
  reviewMatch,
  saveParams,
  saveSectors,
  typeException,
} from "@/server/actions";
import { modelStatus } from "@/server/local-model";
import { ready } from "@/server/db";
import { env, type Env } from "@/server/env";
import { loadTrials } from "@/server/trials";
import { appNow } from "@/server/queries";
const LABELS: Record<string, string> = {
  minSessions: "Sessions of history needed",
  minPrice: "Lowest price, $",
  minDollarVolume: "Lowest daily dollar volume",
  extensionLimit: "Too extended at (× typical day)",
  extensionFull: "Full credit under (× typical day)",
  minScore: "Lowest score",
  minCoverage: "Lowest evidence coverage, %",
  minRewardRisk: "Lowest reward to risk",
  stopMultiple: "Stop distance (× typical day)",
  targetR: "Target (× risk)",
  openBufferMin: "Wait after open, minutes",
  closeBufferMin: "Stop before close, minutes",
  quoteMaxAgeS: "Oldest usable quote, seconds",
  maxSpread: "Widest spread (0.002 is 0.2%)",
  haltMaxAgeMin: "Oldest halt check, minutes",
  slippageBps: "Slippage, basis points",
  feePerSide: "Fee per order, $",
  maxExposure: "Largest position (0.1 is 10%)",
  riskPerTrade: "Planned loss (0.0025 is 0.25%)",
  dailyLossStop: "Daily loss pause (0.005 is 0.5%)",
  reactionDelayS: "Reaction delay, seconds",
  intentTimeoutMin: "Request expires after, minutes",
  holdSessions: "Longest hold, sessions",
  relVolumeMinSessions: "Sessions needed to compare volume",
  startingBalance: "Starting balance, $",
};
export default async function Settings() {
  const sql = await ready(),
    now = await appNow(sql),
    e = env(),
    demo = e.APP_MODE === "demo",
    cfg = await currentConfig(sql, now),
    [cs, mb, gaps, quota, used, notes, audit] = await Promise.all([
      sql`select * from desk.connectors order by id`,
      databaseMb(sql),
      sql`select stream, from_at, to_at, reason from desk.coverage_gaps order by id desc limit 8`,
      sql`select * from desk.quota_buckets where provider = 'adanos'`,
      sql`select coalesce(sum(cost) filter (where provider = 'adanos'),0)::int n, coalesce(sum(cost) filter (where provider = 'sentisense'),0)::int talk from desk.quota_ledger where status <> 'refunded' and at > ${new Date(+now - 31 * 864e5)}`,
      sql`select value from desk.settings where key = 'notifications'`,
      sql`select at, action from desk.audit_log order by id desc limit 8`,
    ]);
  const [moved, [follows], tests] = await Promise.all([
      sql<
        { d: string; n: number }[]
      >`select d, sum(n::float) n from desk.settings, jsonb_each_text(value) x(d, n) where key in ('transfer','transfer_site') group by d`,
      sql<{ value: { did: string; handle: string }[] }[]>`select value from desk.settings where key = 'bluesky_accounts'`,
      loadTrials(sql, now),
    ]),
    testing = tests.find((t) => t.status === "sealed"),
    days = moved.map((r) => [r.d, r.n] as const).sort(([a], [b]) => (a < b ? 1 : -1)),
    // The first and last days are usually partial, so a full day in between is the fairer rate.
    full = days.slice(1, -1).slice(0, 7),
    rate = (full.length ? full : days).reduce((n, [, b]) => n + Number(b), 0) / Math.max(1, (full.length ? full : days).length),
    nearby = /@?(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(e.DATABASE_URL ?? "");
  const [feeds, held, types, dates, liked, model, work, beat, written] = await Promise.all([
    sql`select id, name, url, tier from desk.sources where added_by = 'owner' and connector = 'announcements' and enabled order by name`,
    sql`select m.document_id::text doc, m.issuer_id, d.title, d.url, s.name from desk.document_issuers m join desk.documents d on d.id = m.document_id join desk.issuers s on s.id = m.issuer_id where m.status = 'quarantined' and d.deleted_at is null order by d.id desc limit 15`,
    sql`select i.symbol, t.security_type, t.note, t.reviewed_at from desk.type_exceptions t join desk.instruments i on i.id = t.instrument_id order by t.reviewed_at desc limit 20`,
    sql`select c.id, c.title, c.on_date::text, c.projected, c.binary_risk, c.source_url, c.added_by, i.symbol from desk.calendar_events c left join lateral (select id, symbol from desk.instruments where issuer_id = c.issuer_id and valid_to is null order by security_type = 'common' desc, symbol limit 1) i on true where c.cancelled_at is null
      and (c.added_by <> 'finnhub' or exists (select 1 from desk.watchlist w where w.instrument_id = i.id) or exists (select 1 from desk.events e where e.issuer_id = c.issuer_id and e.stage not in ('superseded','expired'))) and c.available_at <= ${now} and c.on_date between ${etDate(now)} and ${etDate(new Date(+now + 30 * 864e5))} order by c.on_date, c.added_by = 'finnhub', i.symbol limit 40`,
    sql<{ value: string[] }[]>`select value from desk.settings where key = 'sectors'`,
    modelStatus(e),
    sql`select (select count(*)::int from desk.jobs where status = 'queued') queued, (select count(*)::int from desk.fetch_runs where started_at > ${new Date(+now - 864e5)}) runs, (select coalesce(sum(bytes), 0)::float from desk.fetch_runs where started_at > ${new Date(+now - 864e5)}) bytes`,
    sql<{ value: { at: string } }[]>`select value from desk.settings where key = 'heartbeat'`,
    sql<
      { ok: number; rejected: number; failed: number }[]
    >`select count(*) filter (where status = 'ok')::int ok, count(*) filter (where status = 'rejected')::int rejected, count(*) filter (where status = 'failed')::int failed from desk.analyses where at > ${new Date(+now - 864e5)}`,
  ]);
  const MODEL = {
    off: "Off. Explanations are rules-based",
    ready: `${e.OLLAMA_MODEL} is ready. ${written[0]!.ok} notes kept, ${written[0]!.rejected} refused and ${written[0]!.failed} timed out in 24 hours`,
    "not running": "Ollama is not answering. Rules-based wording is used",
    "not installed": `${e.OLLAMA_MODEL} is not installed. Nothing is downloaded for you`,
    "not local": `${e.OLLAMA_MODEL} runs in the cloud, so it is refused`,
  }[model];
  const by = new Map(cs.map((c) => [c.id, c])),
    extra = [
      {
        id: "adanos",
        label: "Adanos X and Reddit",
        needs: ["ADANOS_API_KEY"] as (keyof Env)[],
        coverage: "Two scans a day of X and Reddit, plus a few lookups a day. Unproven stories go first",
        terms: "Free plan, personal use",
      },
      {
        id: "sentisense",
        label: "SentiSense",
        needs: ["SENTISENSE_API_KEY"] as (keyof Env)[],
        coverage: "Market mood, top stories, how much 22 stocks a day are talked about on X, Reddit, YouTube and in the news, and insider and Congress trades",
        terms: "Free plan, personal research",
      },
      {
        id: "jetstream",
        label: "Bluesky stream",
        needs: ["ENABLE_JETSTREAM"] as (keyof Env)[],
        coverage: "Posts naming a tracked company, while the worker runs",
        terms: "Public stream",
      },
    ],
    share = mb / e.DB_BUDGET_MB,
    n = notes[0]?.value ?? {};
  return (
    <div className="space-y-8">
      <div>
        <h1>Connections and settings</h1>
        <p className="mt-1 max-w-prose text-soft">Where the news and prices come from, and how strict the rules are. You can leave all of this as it is.</p>
      </div>
      <Section
        title="Sources"
        about="Each service the app reads. Working is good. A failing one is tried again by itself, so you only need to act if it stays red for a day."
      >
        {demo ? (
          <p className="max-w-prose text-sm">
            The demo contacts nobody. Everything comes from a seeded generator. Real sources live in a separate research database: see docs/activation.md.
          </p>
        ) : !e.ENABLE_COLLECTION ? (
          <p className="mb-3 text-sm text-open">
            Collection is off. Set ENABLE_COLLECTION=true in .env and restart the worker. You can still test one source at a time.
          </p>
        ) : null}
        {!demo && (
          <ul className="divide-y">
            {[...ADAPTERS, ...extra].map((a) => {
              const c = by.get(a.id),
                missing = a.needs.filter((k) => !e[k]);
              return (
                <li key={a.id} className="grid gap-x-6 gap-y-1 py-3 text-sm md:grid-cols-[1fr_1fr_auto]">
                  <div>
                    <p className="font-medium">{a.label}</p>
                    <p className="text-soft">{a.coverage}</p>
                    <p className="text-soft">{a.terms}</p>
                  </div>
                  <div>
                    {missing.length ? (
                      <Tag tone="plain">Not connected. Set {missing.join(", ")}</Tag>
                    ) : c?.paused ? (
                      <Tag>Paused</Tag>
                    ) : c?.failures ? (
                      <Tag tone="bad">
                        {words(c.error_kind ?? "failed")}: {c.error}
                      </Tag>
                    ) : c?.last_success ? (
                      <Tag tone={c.error_kind ? "open" : "good"}>{c.error_kind ? `Partly working: ${c.error}` : "Working"}</Tag>
                    ) : (
                      <Tag tone="open">Never checked</Tag>
                    )}
                    <p className="mt-1 text-soft">
                      Last success {c?.last_success ? ago(c.last_success, now) : "never"}. Last try {c?.last_attempt ? ago(c.last_attempt, now) : "never"}.
                      {c?.next_due && !missing.length ? ` Next ${dateTime(c.next_due)}.` : ""}
                    </p>
                  </div>
                  {c && (
                    <ActionForm action={connectorControl} className="flex flex-wrap items-start gap-2">
                      <input type="hidden" name="id" value={a.id} />
                      {!missing.length && !extra.some((x) => x.id === a.id) && (
                        <button className="btn" name="do" value="test" aria-label={`Test ${a.label}`}>
                          Test
                        </button>
                      )}
                      <button className="btn" name="do" value={c.paused ? "resume" : "pause"} aria-label={`${c.paused ? "Resume" : "Pause"} ${a.label}`}>
                        {c.paused ? "Resume" : "Pause"}
                      </button>
                    </ActionForm>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      <div className="grid gap-8 md:grid-cols-2">
        <Section title="Capacity" about="How much of the free limits is used.">
          <Facts
            items={[
              [
                "Storage",
                `${mb.toFixed(0)} MB of ${e.DB_BUDGET_MB} MB, ${Math.round(share * 100)}%${demo ? " (includes the saved copy used by Reset demo)" : share >= 0.9 ? ". Low-value collection is paused" : share >= 0.8 ? ". Compacting" : ""}`,
              ],
              [
                "Adanos calls",
                `${used[0]!.n} of ${quota[0]?.cap ?? e.ADANOS_WINDOW_CAP} in 31 days${quota[0]?.provider_remaining != null ? `. Provider says ${quota[0].provider_remaining} left` : ""}`,
              ],
              ...(e.SENTISENSE_API_KEY ? [["SentiSense calls", `${used[0]!.talk} of 950 in 31 days`] as [string, string]] : []),
              [
                "Runner",
                `${e.RUNNER_MODE === "worker" ? "Local worker" : "Hosted schedule"}. ${demo ? "Moves the demo clock while it plays" : beat[0] ? `Last seen ${ago(beat[0].value.at, now)}` : "Never seen"}`,
              ],
              ["Last 24 hours", `${work[0]!.runs} checks, ${(work[0]!.bytes / 1e6).toFixed(1)} MB downloaded, ${work[0]!.queued} rechecks waiting`],
              [
                "Database transfer",
                days.length
                  ? `${(Number(days[0]![1]) / 1e6).toFixed(0)} MB today, about ${((rate * 30) / 1e9).toFixed(1)} GB a month at this rate. ${nearby && !e.SITE_DATABASE_URL ? "The database is on this computer, so none of it is billed" : nearby ? "This is only the website's copy. The main database is on this computer" : "Compare this with your database plan's monthly limit"}`
                  : "Not measured yet",
              ],
              ["Local model", MODEL],
            ]}
          />
        </Section>
        <Section title="Gaps in coverage" about="Times when the app was not listening and may have missed news.">
          {gaps.length ? (
            <ul className="space-y-1 text-sm">
              {gaps.map((g, i) => (
                <li key={i}>
                  {words(g.stream)}: {dateTime(g.from_at)} to {dateTime(g.to_at)}, {g.reason}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">None recorded.</p>
          )}
        </Section>
      </div>
      <Section
        title="Needs your review"
        about="Stories the app could not match to a company with certainty. Answer yes or no if you know. Skipping them is safe."
        aside={`${held.length} uncertain matches`}
      >
        {held.length ? (
          <ul className="divide-y text-sm">
            {held.map((h) => (
              <li key={h.doc + h.issuer_id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <Out href={h.url}>{h.title}</Out>
                  <span className="block text-soft">Is this about {h.name}?</span>
                </span>
                <ActionForm action={reviewMatch} className="flex flex-wrap gap-2">
                  <input type="hidden" name="document" value={h.doc} />
                  <input type="hidden" name="issuer" value={h.issuer_id} />
                  <button className="btn" name="do" value="link" aria-label={`Yes, link to ${h.name}`}>
                    Yes
                  </button>
                  <button className="btn" name="do" value="reject" aria-label={`No, not ${h.name}`}>
                    No
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-soft">Nothing is waiting. Ambiguous company names are held here instead of being guessed.</p>
        )}
        <details className="mt-4">
          <summary className="text-sm font-medium">Correct a security type</summary>
          <ActionForm action={typeException} className="mt-3 grid max-w-xl gap-2 sm:grid-cols-2">
            <label className="text-sm">
              Ticker
              <input name="symbol" required className="field" />
            </label>
            <label className="text-sm">
              Type
              <select name="type" className="field">
                {["common", "adr", "fund", "unit", "warrant", "preferred", "right", "note", "unknown"].map((x) => (
                  <option key={x} value={x}>
                    {x === "adr" ? "ADR" : words(x)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm sm:col-span-2">
              What did you check?
              <input name="note" required className="field" />
            </label>
            <button className="btn justify-self-start">Save type</button>
          </ActionForm>
          {types.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {types.map((x) => (
                <li key={x.symbol}>
                  {x.symbol}: {words(x.security_type)}, {x.note} <span className="text-soft">{dateTime(x.reviewed_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </details>
      </Section>
      <div className="grid gap-8 md:grid-cols-2">
        <Section title="Next 30 days" aside={<Out href="https://www.fda.gov/advisory-committees/advisory-committee-calendar">FDA committee calendar</Out>}>
          {dates.length ? (
            <ul className="space-y-2 text-sm">
              {dates.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">
                    {x.symbol} <Out href={x.source_url}>{x.title}</Out>
                    <span className="block text-soft">
                      {plainDay(x.on_date)}
                      {x.projected ? ", expected" : ""}
                      {x.binary_risk ? ". Can gap either way" : ""}
                    </span>
                  </span>
                  <ActionForm action={cancelCalendar}>
                    <button className="btn" name="id" value={x.id} aria-label={`Remove ${x.title}`}>
                      Remove
                    </button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">No dated events recorded.</p>
          )}
          <p className="mt-2 text-sm text-soft">
            The first 40 for stocks you watch or that are in the news. Earnings dates come from Finnhub and can move until the company confirms them. Other
            dates come from company announcements and your entries, so some are missing.{" "}
            <a className="link" href="/search#add">
              Add one
            </a>
          </p>
        </Section>
        <Section title="Sectors you prefer">
          <ActionForm action={saveSectors} className="space-y-3">
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {SECTORS.map((x) => (
                <label key={x} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" name="sector" value={x} defaultChecked={liked[0]?.value.includes(x)} />
                  {x}
                </label>
              ))}
            </div>
            <button className="btn">Save sectors</button>
          </ActionForm>
          <p className="mt-2 text-sm text-soft">These fill the watchlist first. Every sector is still searched, and scores do not change.</p>
        </Section>
      </div>
      <Section title="Bluesky accounts you follow here">
        {follows?.value.length ? (
          <ul className="mb-4 space-y-2 text-sm">
            {follows.value.map((x) => (
              <li key={x.did} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <Out href={`https://bsky.app/profile/${x.did}`}>{x.handle}</Out>
                </span>
                <ActionForm action={removeAccount}>
                  <button className="btn" name="did" value={x.did} aria-label={`Remove ${x.handle}`}>
                    Remove
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul>
        ) : null}
        <ActionForm action={addAccount} className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            Handle
            <input name="handle" required placeholder="name.bsky.social" className="field" />
          </label>
          <button className="btn">Add account</button>
        </ActionForm>
        <p className="mt-2 max-w-prose text-sm text-soft">
          Other people&rsquo;s posts need market wording beside a company name. These accounts only need to name the company. Their posts still arrive as
          unverified.
        </p>
      </Section>
      <Section title="Your feeds" aside="RSS or Atom">
        {feeds.length > 0 && (
          <ul className="mb-4 space-y-2 text-sm">
            {feeds.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <Out href={x.url}>{x.name}</Out> <span className="text-soft">{x.tier === "primary" ? "Company's own" : "Reporting"}</span>
                </span>
                <ActionForm action={removeFeed}>
                  <button className="btn" name="id" value={x.id} aria-label={`Stop ${x.name}`}>
                    Stop
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
        <ActionForm action={addFeed} className="grid max-w-xl gap-2 sm:grid-cols-2">
          <label className="text-sm">
            Name
            <input name="name" required className="field" />
          </label>
          <label className="text-sm">
            Feed address (https)
            <input name="url" type="url" required className="field" />
          </label>
          <label className="text-sm">
            Ticker, if it covers one company
            <input name="symbol" className="field" />
          </label>
          <label className="text-sm">
            Industry
            <input name="industry" className="field" />
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="official" />
            This is the company&rsquo;s or agency&rsquo;s own feed, so it counts as an original source
          </label>
          <button className="btn justify-self-start">Check and add</button>
        </ActionForm>
        <p className="mt-2 max-w-prose text-sm text-soft">Check that the publisher allows automated reading. Only this exact address is ever opened.</p>
      </Section>
      <Section
        title="Import events"
        aside={
          <a className="link" href="/api/example?kind=events">
            Download an example
          </a>
        }
      >
        <ActionForm action={importEvents} className="grid max-w-xl gap-2">
          <label className="text-sm">
            Event CSV file
            <input type="file" name="file" accept=".csv,text/csv" required className="field py-1.5" />
          </label>
          <div className="flex gap-2">
            <button className="btn" name="do" value="preview">
              Check events
            </button>
            <button className="btn btn-main" name="do" value="import">
              Import events
            </button>
          </div>
        </ActionForm>
        <p className="mt-2 text-sm text-soft">Links are saved, never opened. Everything arrives as an unverified lead.</p>
      </Section>
      <Section
        title="Import daily prices"
        aside={
          <a className="link" href="/api/example">
            Download an example
          </a>
        }
      >
        <ActionForm action={importCsv} className="grid max-w-xl gap-2">
          <label className="text-sm">
            CSV file
            <input type="file" name="file" accept=".csv,text/csv" required className="field py-1.5" />
          </label>
          <div className="flex gap-2">
            <button className="btn" name="do" value="preview">
              Check file
            </button>
            <button className="btn btn-main" name="do" value="import">
              Import
            </button>
          </div>
        </ActionForm>
        <p className="mt-2 max-w-prose text-sm text-soft">Imported prices are for exploring. They never make a stock eligible and never enter results.</p>
      </Section>
      <Section
        title="Rules"
        about="How strict the app is. If you are new, keep the defaults. Loosening them gives more ideas, not better ones."
        aside={`Version ${cfg.id}`}
      >
        <p className="mb-3 max-w-prose text-sm text-soft">
          These are starting assumptions, not a proven edge. Any change starts a new cohort, leaves old decisions as they were, and seals its results for 20
          sessions so it is judged on days nobody has seen.
        </p>
        <ActionForm action={saveParams} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Object.keys(DEFAULTS).map((k) => (
              <label key={k} className="text-sm">
                {LABELS[k] ?? k}
                <input name={k} type="number" step="any" min="0" defaultValue={cfg.params[k as keyof typeof cfg.params]} className="field" />
              </label>
            ))}
          </div>
          <label className="block max-w-xl text-sm">
            Why are you changing this?
            <input name="reason" className="field" />
          </label>
          {testing && (
            <label className="flex max-w-xl items-start gap-2 text-sm">
              <input type="checkbox" name="cut" className="mt-1" />
              End the running test of version {testing.id} without a result. It would otherwise finish {dateTime(testing.to)}
            </label>
          )}
          <button className="btn">Save rules</button>
        </ActionForm>
      </Section>
      <Section title="Notifications" about="When the app may interrupt you.">
        <div className="space-y-3">
          <AskNotify />
          <ActionForm action={preferences} className="grid max-w-xl gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="browser" defaultChecked={n.browser} />
              Notify me while this app is open in a browser
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-sm">
                Quiet from, Eastern
                <input type="time" name="quietFrom" defaultValue={n.quietFrom} className="field" />
              </label>
              <label className="text-sm">
                Quiet until
                <input type="time" name="quietTo" defaultValue={n.quietTo} className="field" />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="urgentAlways" defaultChecked={n.urgentAlways} />
              Urgent risk alerts ignore quiet hours
            </label>
            <button className="btn justify-self-start">Save</button>
          </ActionForm>
          <p className="text-sm text-soft">Nothing is delivered when the browser is closed. The demo never sends notifications.</p>
        </div>
      </Section>
      <Section title="Recent activity" about="Changes you made, for your own records.">
        <ul className="space-y-1 text-sm">
          {audit.map((a, i) => (
            <li key={i}>
              <span className="text-soft">{dateTime(a.at)}</span> {words(a.action)}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
