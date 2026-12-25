import Link from "next/link";
import { ago, dateTime, pct, plainDay, shortDay } from "@/components/format";
import { Change, Company, Funds, Heatmap, More, Named, StoryList, UpDown, Waiting } from "@/components/market";
import { Credit, Meter, Reason, timesText } from "@/components/talk";
import { money } from "@/components/trades";
import { Section, StateTag, Tag } from "@/components/ui";
import { yearly } from "@/domain/market";
import { moodOf, rank } from "@/domain/talk";
import { ready } from "@/server/db";
import { board, known, lists, reports } from "@/server/market";
import { appNow, cards, position, shell } from "@/server/queries";
import { moodMoves, talk } from "@/server/talk";
/** 0 is fear and 100 is greed. */
const feeling = (x: number) => (x < 25 ? "Very worried" : x < 45 ? "Worried" : x <= 55 ? "Calm" : x <= 75 ? "Hopeful" : "Very hopeful");
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x)}`;
export default async function Home() {
  const sql = await ready(),
    now = await appNow(sql),
    [l, all, held, sh, rows, moves, soon] = await Promise.all([
      lists(sql, now, [
        "market:now",
        "market:summary",
        "market:options",
        "market:products",
        "economy:rates",
        "economy:prices",
        "economy:jobless",
        "talk:mood",
        "talk:stories",
        "trades:together",
      ]),
      cards(sql, now),
      position(sql),
      shell(),
      talk(sql, now),
      moodMoves(sql, now),
      reports(sql, now, 35, 2, 1e10),
    ]),
    b = await board(sql, l),
    mood = l["talk:mood"]?.value,
    summary = l["market:summary"]?.value,
    bets = l["market:options"]?.value,
    goods = l["market:products"]?.value.filter((p) => p.growth !== null).sort((x, y) => y.growth! - x.growth!) ?? [],
    stories = l["talk:stories"]?.value.list.slice(0, 7) ?? [],
    together = l["trades:together"]?.value.slice(0, 4) ?? [],
    rates = l["economy:rates"]?.value ?? [],
    rate = rates.at(-1),
    living = yearly(l["economy:prices"]?.value ?? [])[0],
    jobless = l["economy:jobless"]?.value[0],
    company = await known(sql, now, [
      ...stories.flatMap((s) => s.symbols),
      ...together.map((x) => x.symbol),
      ...goods.slice(0, 6).flatMap((g) => g.symbol ?? []),
      ...(bets?.stocks.slice(0, 6).map((x) => x.symbol) ?? []),
    ]),
    loud = rank(rows).loud,
    index = b?.funds.filter((f) => f.group === "index") ?? [],
    lead = all.find((c) => ["paper_candidate", "watching", "data_unavailable", "extended"].includes(c.state)),
    qualifies = lead?.state === "paper_candidate",
    stage = (...s: string[]) => all.filter((c) => s.includes(c.stage)).length,
    tops = [...(b?.tiles.slice(0, 50) ?? [])].sort((x, y) => Math.abs(y.change) - Math.abs(x.change)).slice(0, 6);
  const meaning = summary?.parts.find((p) => /what it means/i.test(p.title)) ?? summary?.parts[0];
  return (
    <div className="space-y-6">
      <h1 className="sr-only">Home</h1>
      <section aria-label="The market right now" className="card flex flex-wrap items-center gap-x-7 gap-y-3 py-3 sm:py-3">
        <p className="text-sm">
          <strong className="font-semibold">{sh.phase === "open" ? "Market open" : "Market closed"}</strong>
          {b && <span className="block text-xs text-soft">{sh.phase === "open" ? "Prices 15 minutes late" : `Prices from ${shortDay(b.day)}`}</span>}
        </p>
        {index.map((f) => (
          <p key={f.symbol} className="text-sm" title={f.about}>
            <span className="block text-xs text-soft">{f.name}</span>
            <Change value={f.change} n={2} />
          </p>
        ))}
        {mood && (
          <div className="w-full min-w-48 sm:ml-auto sm:w-56">
            <Link href="/talk" className="flex justify-between text-sm hover:underline">
              <span className="text-soft">Market mood</span>
              <span>
                <strong className="font-semibold">{feeling(mood.score)}</strong> {mood.score} of 100
              </span>
            </Link>
            <div className="-mt-3">
              <Meter value={mood.score} />
            </div>
          </div>
        )}
      </section>
      <section aria-label="Our own check" className="card grid gap-x-8 gap-y-4 border-l-4 border-l-ink lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
        <div className="min-w-0">
          <h2>{held ? "You have an open paper position" : qualifies ? `${lead.symbol} meets every rule` : "Is there anything to act on?"}</h2>
          <p className="mt-1 text-soft">
            {held
              ? `${held.symbol}. Check how it is doing before you look at anything new.`
              : !sh.ok
                ? "Nothing has been scanned yet."
                : qualifies
                  ? "The news is solid and the price has not run away. Good enough to practise on with pretend money."
                  : "No setup qualifies right now. That is a normal result, and waiting costs nothing."}
          </p>
          {lead && (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <StateTag state={lead.state} />
              <Link className="link min-w-0" href={`/event/${lead.event_id}`}>
                {lead.symbol}: {lead.title}
              </Link>
            </p>
          )}
          <p className="mt-3">
            <Link className="btn" href={held ? "/position" : "/today"}>
              {held ? "Open the position" : "See today’s check"}
            </Link>
          </p>
        </div>
        <dl className="grid grid-cols-3 gap-6 text-sm lg:text-right">
          {[
            ["stories checked in five days", all.length],
            ["proven by an original source", stage("confirmed")],
            ["not proven yet", stage("reported", "unverified")],
          ].map(([k, v]) => (
            <div key={k} className="flex flex-col-reverse justify-end lg:w-28">
              <dt className="text-soft">{k}</dt>
              <dd className="text-2xl font-semibold tracking-tight">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Section
          title="Where is the market moving?"
          about="The 100 most valuable companies this app knows the size of, grouped by industry. Green rose, red fell. Click a box to read about the company."
          aside={b ? (sh.phase === "open" ? dateTime(b.at) : `${shortDay(b.day)} close`) : null}
        >
          {b ? (
            <>
              <Heatmap tiles={b.tiles} />
              <div className="mt-5 grid gap-x-8 gap-y-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] md:items-start">
                <UpDown up={b.tiles.filter((t) => t.change > 0).length} down={b.tiles.filter((t) => t.change < 0).length} of="of the 100 largest" />
                <div>
                  <h3 className="mb-1">Biggest moves among the 50 largest</h3>
                  <ul className="grid gap-x-8 sm:grid-cols-2">
                    {tops.map((t) => (
                      <li key={t.symbol} className="flex items-baseline justify-between gap-3 border-b py-1.5">
                        <Company symbol={t.symbol} name={t.name} />
                        <Change value={t.change} />
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <More href="/markets">All stocks: what rose, what fell and why</More>
            </>
          ) : (
            <Waiting when="Prices arrive every 15 minutes while the market is open." />
          )}
        </Section>
        <Section title="What is the market saying?" aside={summary ? dateTime(summary.at) : null}>
          {summary ? (
            <>
              <p className="text-base">{summary.headline}</p>
              {meaning && (
                <div className="mt-4 space-y-2 border-t pt-4 text-sm">
                  <h3>What it means</h3>
                  {meaning.lines.slice(0, 3).map((x) => (
                    <p key={x}>{x}</p>
                  ))}
                </div>
              )}
              {summary.parts
                .filter((p) => /week ahead|coming/i.test(p.title))
                .map((p) => (
                  <div key={p.title} className="mt-4 border-t pt-4 text-sm">
                    <h3 className="mb-1">{p.title}</h3>
                    <ul className="space-y-1.5 text-soft">
                      {p.lines.slice(0, 6).map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              <p className="mt-4 text-xs text-soft">Written by SentiSense’s computer, not checked by this app.</p>
              <More href="/stories#summary">Read the whole summary</More>
            </>
          ) : (
            <Waiting when="A new summary arrives twice each trading day." />
          )}
        </Section>
      </div>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3 md:max-xl:[&>*:last-child]:col-span-2">
        <Section title="Who is suddenly talked about?" about="Much more talk than normal, and whether there is a real reason.">
          {loud.length ? (
            <ul className="divide-y divide-rule">
              {loud.slice(0, 5).map((r) => (
                <li key={r.symbol} className="py-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <Company symbol={r.symbol} name={r.name} />
                    <strong className="font-semibold whitespace-nowrap">{timesText(r.times!)}</strong>
                  </div>
                  <div className="mt-1">
                    <Reason story={r.story} short />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-soft">Nobody stands out right now.</p>
          )}
          <More href="/talk">Everyone being talked about</More>
        </Section>
        <Section title="How are other markets doing?" about="One fund stands in for each market.">
          {b ? <Funds list={b.funds.filter((f) => f.group === "other")} /> : <Waiting when="Prices arrive while the market is open." />}
          <More href="/markets/funds">Industries, countries and what they mean</More>
        </Section>
        <Section title="Where did the mood change?" about="This month’s average mood, then this week’s. Above 0 is hopeful.">
          {moves.length ? (
            <ul className="divide-y divide-rule">
              {moves.slice(0, 7).map((m) => (
                <li key={m.symbol} className="py-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <Company symbol={m.symbol} name={m.name} />
                    <span className="text-sm whitespace-nowrap">
                      {signed(m.month)} → <strong className="font-semibold">{signed(m.week)}</strong>
                    </span>
                  </div>
                  <p className="text-sm text-soft">{m.week >= m.month ? "More hopeful" : "More worried"}</p>
                </li>
              ))}
            </ul>
          ) : (
            <Waiting when="The list arrives each trading morning." />
          )}
          <More href="/talk">Moods in detail</More>
        </Section>
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Section
          title="What are the top stories?"
          about="What the press and the crowd share most."
          aside={l["talk:stories"] ? ago(l["talk:stories"].at, now) : null}
        >
          {stories.length ? <StoryList list={stories} company={company} now={now} check /> : <Waiting when="Stories arrive four times each trading day." />}
          <More href="/stories">All stories</More>
        </Section>
        <div className="space-y-6">
          <Section title="Where are several insiders buying?" about="People inside the company, using their own money.">
            {together.length ? (
              <ul className="divide-y divide-rule">
                {together.map((x) => (
                  <li key={x.symbol} className="flex items-baseline justify-between gap-3 py-2.5">
                    <Named symbol={x.symbol} company={company} />
                    <span className="text-sm whitespace-nowrap">
                      <strong className="font-semibold">{x.people} buyers</strong> <span className="text-soft">{money(x.value)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-soft">None in the last 30 days.</p>
            )}
            <More href="/trades">Insiders and Congress</More>
          </Section>
          <Section title="Who reports results soon?" about="The next large companies. A price can jump either way on that day.">
            {soon.length ? (
              <ul className="divide-y divide-rule">
                {soon.slice(0, 6).map((r) => (
                  <li key={r.symbol + r.on_date} className="flex items-baseline justify-between gap-3 py-2">
                    <Company symbol={r.symbol} name={r.name} />
                    <span className="text-sm whitespace-nowrap text-soft">{shortDay(r.on_date)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-soft">No dates known for the next five weeks.</p>
            )}
            <More href="/markets/earnings">The whole calendar</More>
          </Section>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3 md:max-xl:[&>*:last-child]:col-span-2">
        <Section title="How is the economy?" about="Three numbers that move the whole market.">
          {rate || living || jobless ? (
            <dl className="space-y-4">
              {rate && (
                <div>
                  <dt className="text-sm text-soft">Interest on a 10-year US government loan</dt>
                  <dd className="text-2xl font-semibold tracking-tight">{rate.ten.toFixed(2)}%</dd>
                  <dd className="text-sm text-soft">{plainDay(rate.date)}. When it rises, shares often struggle.</dd>
                </div>
              )}
              {living && (
                <div>
                  <dt className="text-sm text-soft">Prices compared with a year earlier</dt>
                  <dd className="text-2xl font-semibold tracking-tight">{pct(living.change)}</dd>
                  <dd className="text-sm text-soft">The central bank aims for about 2%.</dd>
                </div>
              )}
              {jobless && (
                <div>
                  <dt className="text-sm text-soft">People looking for work</dt>
                  <dd className="text-2xl font-semibold tracking-tight">{jobless.value.toFixed(1)}%</dd>
                </div>
              )}
            </dl>
          ) : (
            <Waiting when="These arrive a few times a day." />
          )}
          <More href="/markets/economy">The economy explained</More>
        </Section>
        <Section title="Which products are in focus?" about="Fastest growing talk this week against last week.">
          {goods.length ? (
            <ul className="divide-y divide-rule">
              {goods.slice(0, 6).map((g) => (
                <li key={g.name} className="flex items-baseline justify-between gap-3 py-2.5">
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{g.name}</span> {g.symbol && <span className="text-sm text-soft">{g.symbol}</span>}
                  </span>
                  <span className="flex items-baseline gap-3 text-sm whitespace-nowrap">
                    {moodOf(g.tone) === "worried" && <Tag tone="bad">Worried</Tag>}
                    {signed(Math.round(g.growth! * 100))}%
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Waiting when="The list arrives each trading morning." />
          )}
          <More href="/products">All products</More>
        </Section>
        <Section title="Where do traders expect a big move?" about="Worked out from what options cost. It says how far, never which way.">
          {bets ? (
            <ul className="divide-y divide-rule">
              {bets.stocks
                .filter((x) => x.move !== null)
                .slice(0, 6)
                .map((x) => (
                  <li key={x.symbol} className="flex items-baseline justify-between gap-3 py-2.5">
                    <Named symbol={x.symbol} company={company} plain={x.name} />
                    <span className="text-sm whitespace-nowrap">±{(x.move! * 100).toFixed(1)}% in 5 days</span>
                  </li>
                ))}
            </ul>
          ) : (
            <Waiting when="The list arrives each trading morning." />
          )}
          <More href="/markets/options">What options tell you</More>
        </Section>
      </div>
      <Credit />
    </div>
  );
}
