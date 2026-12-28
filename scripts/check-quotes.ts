import { liveSymbols } from "../src/engine/watchlist";
import { currentConfig } from "../src/engine/evaluate";
import { loadSessions, snapshot } from "../src/engine/market";
import { etDate, marketState } from "../src/domain/time";
import { safeFetch } from "../src/providers/http";
import { KEYED_ADAPTERS } from "../src/providers/keyed";
import { ready } from "../src/server/db";
import { envSchema, loadEnvFiles } from "../src/server/env";
/**
 * Reports whether live prices are arriving. It only reads the database.
 * With --ask it also makes one real request to Alpaca and stores nothing.
 */
const mode = loadEnvFiles(),
  sql = await ready(),
  lines: string[] = [];
let failed = false;
const say = (ok: boolean | null, text: string) => {
  lines.push(`${ok === null ? "note" : ok ? "pass" : "FAIL"}  ${text}`);
  if (ok === false) failed = true;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
try {
  const now = new Date(),
    state = marketState(now, await loadSessions(sql, now)),
    symbols = await liveSymbols(sql);
  say(mode === "research", `mode is ${mode}`);
  say(symbols.length > 0, `${symbols.length} symbols are chosen for live prices`);
  if (process.argv.includes("--ask")) {
    const quotes = KEYED_ADAPTERS.find((a) => a.id === "alpaca_quotes")!,
      b = await quotes.run({
        fetch: safeFetch,
        env: envSchema.parse(process.env),
        now,
        cursor: {},
        symbols,
        ciks: [],
        watches: [],
        deadline: Date.now() + 20_000,
      }),
      got = b.quotes ?? [],
      newest = got.reduce((m, q) => Math.max(m, +q.at), 0);
    say(
      got.length >= symbols.length * 0.9,
      `Alpaca answered for ${got.length} of ${symbols.length} symbols, newest ${newest ? new Date(newest).toISOString() : "none"}`,
    );
  }
  if (state.phase !== "open") {
    const next = state.next?.openAt.toISOString() ?? "unknown";
    say(process.argv.includes("--ask") ? null : false, `the market is ${state.phase}, next open ${next}. Stored prices can only be checked while it is open`);
  } else {
    const read = async () => {
        const [r] = await sql<
          { received: Date | null }[]
        >`select max(received_at) received from desk.quotes where received_at >= ${state.session!.openAt} and at >= ${state.session!.openAt}`;
        return r!;
      },
      before = await read();
    // Prices are asked for about once a minute.
    await wait(75_000);
    const after = await read(),
      at = new Date();
    say(
      !!after.received && +at - +after.received < 180_000,
      `last prices arrived ${after.received ? `${Math.round((+at - +after.received) / 1000)} seconds ago` : "never"}`,
    );
    say(!!after.received && +after.received > +(before.received ?? 0), "new prices arrived during this check");
    const s = await snapshot(sql, at, (await currentConfig(sql, at)).params),
      live = [...s.items.values()].filter((m) => symbols.includes(m.instrument.symbol)),
      today = live.filter((m) => m.quote && etDate(m.quote.at) === etDate(at)),
      priced = today.filter((m) => m.quote!.bid && m.quote!.ask),
      crossed = priced.filter((m) => m.quote!.bid! > m.quote!.ask!),
      stale = today.filter((m) => +at - +m.quote!.at > 5 * 60_000);
    // The chosen symbols change during the day, so only today's current choice is counted.
    const missing = symbols.filter((x) => !today.some((m) => m.instrument.symbol === x));
    say(
      today.length >= symbols.length * 0.8,
      `${today.length} of ${symbols.length} chosen symbols have a price from today's session${missing.length ? `, missing: ${missing.join(", ")}` : ""}`,
    );
    say(priced.length >= symbols.length * 0.7, `${priced.length} have both a bid and an ask, ${stale.length} are older than 5 minutes`);
    say(crossed.length < 3, `${crossed.length} have a bid above the ask`);
    say(s.spyMove !== null, s.spyMove === null ? "SPY has no move today" : `SPY is ${(s.spyMove * 100).toFixed(2)}% today`);
    const wild = today.filter((m) => m.dayMove !== null && Math.abs(m.dayMove) > 0.4).map((m) => m.instrument.symbol);
    say(wild.length ? null : true, wild.length ? `moves over 40%, worth a look: ${wild.join(", ")}` : "no price is implausibly far from the last close");
    say(
      s.haltAgeMin !== null && s.haltAgeMin < 10,
      s.haltAgeMin === null ? "trading halts have not been read" : `trading halts were read ${s.haltAgeMin.toFixed(1)} minutes ago`,
    );
    const [bars] = await sql<{ n: number }[]>`select count(distinct instrument_id)::int n from desk.intraday_bars where session_date = ${etDate(at)}`;
    say(
      +at - +state.session!.openAt > 50 * 60_000 ? bars!.n > 0 : null,
      `${bars!.n} symbols have 15-minute history for today, which runs at least 16 minutes behind`,
    );
  }
  for (const c of await sql<
    { id: string; error_kind: string | null; error: string | null; paused: boolean; enabled: boolean }[]
  >`select id, error_kind, error, paused, enabled from desk.connectors where id in ('alpaca_quotes','alpaca_intraday','halts') order by id`)
    say(
      c.enabled && !c.paused && (!c.error_kind || c.error_kind === "partial"),
      `${c.id} ${!c.enabled ? "is off" : c.paused ? "is paused" : c.error_kind ? `reports ${c.error_kind}: ${c.error}` : "reports no error"}`,
    );
} catch (e) {
  say(false, `the check stopped: ${(e as Error).message}`);
} finally {
  await sql.end();
}
console.log(`Live prices, ${new Date().toISOString()}\n${lines.join("\n")}\n${failed ? "Result: problems found" : "Result: no problems found"}`);
process.exitCode = failed ? 1 : 0;
