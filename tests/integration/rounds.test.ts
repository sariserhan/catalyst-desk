import { afterAll, beforeAll, expect, it } from "vitest";
import { nothingNew } from "@/engine/cycle";
import { tick } from "@/runner/tick";
import { envSchema } from "@/server/env";
import { etInstant } from "@/domain/time";
import { at, DAY, later, scene } from "./scene";
let w: Awaited<ReturnType<typeof scene>>;
beforeAll(async () => {
  w = await scene();
  // The server's change counters for the price tables can lag. Every connection is asked to report now, so a late one does not look like news.
  const counted = async () =>
    (
      await w.sql<
        { ok: boolean }[]
      >`select bool_and(n_tup_ins >= case relname when 'daily_bars' then (select count(*) from desk.daily_bars) else (select count(*) from desk.intraday_bars) end) ok
      from pg_stat_user_tables where schemaname = 'desk' and relname in ('daily_bars','intraday_bars')`
    )[0]!.ok;
  for (let i = 0; i < 20 && !(await counted()); i++)
    await Promise.all(Array.from({ length: 12 }, () => w.sql`select pg_stat_force_next_flush(), pg_sleep(0.05)`));
  expect(await counted()).toBe(true);
}, 30_000);
afterAll(() => w.drop());
const env = envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "false" }),
  run = (s: number, o = {}) => tick(w.sql, { now: later(s), deadline: Date.now() + 30_000, env, ...o }),
  quiet = async (s: number, o = {}) => (await run(s, o)).quiet ?? false;
/** Rounds repeat until their own writes have settled, then stay quiet. */
const settle = async (s: number) => {
  for (let i = 0; i < 4; i++) if (await quiet(s + i)) return s + i;
  throw new Error("never quiet");
};
it("skips a round when nothing changed, and never for longer than the limit", async () => {
  expect(await quiet(0)).toBe(false);
  await settle(1);
  expect(await quiet(30)).toBe(true);
  expect(await quiet(31, { force: true })).toBe(false);
  expect(await quiet(60)).toBe(true);
  expect(await quiet(31 + 125)).toBe(false);
});
it("runs a round at once for each kind of change, from any program", async () => {
  let t = await settle(160);
  const one = (await w.sql<{ id: string }[]>`select id from desk.instruments where symbol = 'NWS'`)[0]!.id;
  const changes: [string, () => Promise<unknown>][] = [
    ["a price", () => w.quote("NWS", 49.98, 50, later(t))],
    ["a story", () => w.sql`update desk.events set title = title || '.' where id = ${w.event}`],
    ["a claim", () => w.sql`update desk.claims set stage = stage where event_id = ${w.event}`],
    [
      "a trading halt",
      () => w.sql`insert into desk.halts (symbol, instrument_id, code, halted_at, observed_at) values ('NWS', ${one}, 'T1', ${later(t)}, ${later(t)})`,
    ],
    ["the end of a halt", () => w.sql`update desk.halts set resume_at = ${later(t)}`],
    ["a removed halt", () => w.sql`delete from desk.halts`],
    [
      "a price alert",
      () =>
        w.sql`insert into desk.watchlist (instrument_id, bucket, reason, priority, alert_move, added_at) values (${one}, 'pinned', 'x', 1, 0.05, ${later(t)}) on conflict (instrument_id) do update set alert_move = 0.05`,
    ],
    ["a new sector", () => w.sql`update desk.issuers set sector = 'Energy' where name = 'Northwind Systems'`],
  ];
  for (const [what, change] of changes) {
    await change();
    expect([what, await quiet(++t)]).toEqual([what, false]);
    t = await settle(t + 1);
  }
});
it("never skips while a simulated order waits", async () => {
  const [p] = await w.sql<{ id: string }[]>`insert into desk.positions (account_id, instrument_id, kind, status, plan, thesis, shares, created_at, config_id)
    select 'owner', id, 'paper', 'pending', '{}', 'x', 1, ${later(0)}, ${w.cfg.id} from desk.instruments where symbol = 'NWS' returning id`;
  for (let i = 0; i < 4; i++) expect(await quiet(400 + i)).toBe(false);
  await w.sql`delete from desk.positions where id = ${p!.id}`;
  await settle(410);
});
it("waits longer outside market hours, but not across a change of session", () => {
  const at = later(0),
    last = { mark: "a", phase: "closed", at },
    now = (min: number, o = {}) => ({ mark: "a", waiting: false, phase: "closed", watching: false, at: new Date(+at + min * 60_000), ...o });
  expect(nothingNew(undefined, now(1))).toBe(false);
  expect(nothingNew(last, now(14))).toBe(true);
  expect(nothingNew(last, now(15))).toBe(false);
  expect(nothingNew(last, now(3, { watching: true }))).toBe(false);
  expect(nothingNew(last, now(1, { phase: "open" }))).toBe(false);
  expect(nothingNew(last, now(1, { mark: "b" }))).toBe(false);
  expect(nothingNew(last, now(1, { waiting: true }))).toBe(false);
});
it("judges a stock again once its late daily bar is in, and leaves one without its bar unjudged", async () => {
  const last = "2026-09-15",
    row = async () => (await w.sql<{ eligible: boolean; reasons: string[] }[]>`select eligible, reasons from desk.eligibility where as_of = ${last}`)[0],
    good = await row();
  expect(good).toMatchObject({ eligible: true, reasons: [] });
  // The day's bars came in pieces, and this one was judged before its own.
  await w.sql`update desk.eligibility set eligible = false, reasons = '{"59 of 60 sessions available","latest session missing"}' where as_of = ${last}`;
  await run(500);
  expect(await row()).toEqual(good);
  // Any other verdict stands.
  await w.sql`update desk.eligibility set eligible = false, reasons = '{"dollar volume below minimum"}' where as_of = ${last}`;
  await run(530);
  expect(await row()).toMatchObject({ eligible: false, reasons: ["dollar volume below minimum"] });
  await w.sql`delete from desk.eligibility where as_of = ${last}`;
  await w.sql`update desk.daily_bars set imported = true where session_date = ${last}`;
  await run(560);
  expect(await row()).toBeUndefined();
  await w.sql`update desk.daily_bars set imported = false where session_date = ${last}`;
  await run(590);
  expect(await row()).toEqual(good);
});
it("judges an older story again when the daily check of its stock changes, once, and starts no trade from it", async () => {
  // Behind 160 newer stories of another company, so it is not among those judged every round.
  await w.sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_public_at, first_detected_at, last_material_at)
    select (select issuer_id from desk.instruments where symbol = 'SPY'), 'other', 'filler:' || i, 'filler ' || i, 'direct', 'unverified', 'unknown', ${later(0)}, ${later(0)}, ${later(600)} from generate_series(1, 160) i`;
  const all = async () =>
      w.sql<
        { state: string; eligible: boolean; reasons: string[] }[]
      >`select state, (features->>'eligible')::boolean eligible, features->'eligibilityReasons' reasons from desk.decisions where event_id = ${w.event} order by decided_at desc, id desc`,
    say = (ok: boolean, reasons: string[]) =>
      w.sql`update desk.eligibility set eligible = ${ok}, reasons = ${reasons} where as_of = '2026-09-15' and instrument_id = (select id from desk.instruments where symbol = 'NWS')`;
  await run(700);
  const n = (await all()).length,
    trades = (await w.sql`select 1 from desk.positions`).length;
  let t = 730;
  for (const [ok, reasons] of [
    [false, ["dollar volume below minimum"]],
    // Only the wording changes. The old reason must not stay on the page.
    [false, ["previous close below minimum"]],
    [true, []],
  ] as [boolean, string[]][]) {
    await say(ok, reasons);
    await run(t);
    const got = await all();
    expect(got[0]).toMatchObject({ eligible: ok, reasons });
    await run(t + 1, { force: true });
    expect(await all()).toHaveLength(got.length);
    t += 30;
  }
  expect(await all()).toHaveLength(n + 3);
  expect(await w.sql`select 1 from desk.positions`).toHaveLength(trades);
});
it("still judges stories when loading took all the time, and repeats a round that was cut short", async () => {
  const flip = async (ok: boolean) => w.sql`update desk.eligibility set eligible = ${ok}, reasons = '{}' where as_of = '2026-09-15'`,
    now = async () =>
      (
        await w.sql<
          { ok: boolean }[]
        >`select (features->>'eligible')::boolean ok from desk.decisions where event_id = ${w.event} order by decided_at desc, id desc limit 1`
      )[0]!.ok,
    late = { deadline: Date.now() - 1 };
  await flip(false);
  expect(await quiet(840, late)).toBe(false);
  expect(await now()).toBe(true);
  // Nothing new has arrived since, but the last round did not finish.
  expect(await quiet(845, late)).toBe(false);
  expect(await quiet(850, { ...late, least: 15_000 })).toBe(false);
  expect(await now()).toBe(false);
  await settle(855);
});
it("judges an older story again once after each session, when the daily check of its stock is in or long overdue", async () => {
  const all = async () =>
      w.sql<
        { codes: string[]; decided_at: Date }[]
      >`select decided_at, (select array_agg(b->>'code') from jsonb_array_elements(blockers) b) codes from desk.decisions where event_id = ${w.event} order by decided_at desc, id desc`,
    go = (when: Date) => tick(w.sql, { now: when, deadline: Date.now() + 30_000, env, force: true }),
    before = await all(),
    trades = (await w.sql`select 1 from desk.positions`).length;
  expect(before[0]!.codes).not.toContain("closed");
  // The session is over, but the check of the stock is not in yet.
  await go(at(17));
  expect(await all()).toHaveLength(before.length);
  await w.sql`insert into desk.eligibility select (jsonb_populate_record(g, jsonb_build_object('as_of', ${DAY}::text))).* from desk.eligibility g where g.as_of = '2026-09-15' and g.instrument_id = (select id from desk.instruments where symbol = 'NWS')`;
  await go(at(17, 5));
  const once = await all();
  expect(once).toHaveLength(before.length + 1);
  expect(once[0]!.codes).toContain("closed");
  await go(at(17, 10));
  await go(at(21));
  expect(await all()).toHaveLength(once.length);
  // The next day's check never comes. The story is not left with yesterday's reasons for it.
  const next = (h: number) => etInstant("2026-09-17", h);
  await go(next(17));
  expect(await all()).toHaveLength(once.length);
  // The 160 newer stories go first, 40 a round.
  for (let i = 0; i < 7; i++) await go(new Date(+next(20) + i * 60_000));
  const twice = await all();
  expect(twice).toHaveLength(once.length + 1);
  expect(twice[0]!.codes).toContain("eligibility_missing");
  expect(await w.sql`select 1 from desk.positions`).toHaveLength(trades);
});
