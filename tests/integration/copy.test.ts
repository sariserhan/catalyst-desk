import { afterAll, beforeAll, expect, it } from "vitest";
import { APART, carry, COPIED, exchange, isCopy, makeCopy, noteAll, prune, shapes, track } from "@/server/copy";
import { connect, type Db } from "@/server/db";
import { testDatabase } from "./db";
import { later, scene, T } from "./scene";
let w: Awaited<ReturnType<typeof scene>>, t: Awaited<ReturnType<typeof testDatabase>>, site: Db, all: Awaited<ReturnType<typeof shapes>>;
const go = () => exchange(w.sql, site, all);
beforeAll(async () => {
  [w, t] = await Promise.all([scene(), testDatabase()]);
  site = t.sql;
  for (const [url, set] of [
    [w.owner, track],
    [t.owner, makeCopy],
  ] as const) {
    const o = connect(url, 1);
    await set(o);
    await o.end();
  }
  all = await shapes(w.sql);
  // What was stored before the changes were noted counts as new once.
  await noteAll(w.sql);
}, 60_000);
afterAll(async () => {
  await w.drop();
  await t.drop();
});
/** A fingerprint of every shared table, leaving out what differs on purpose. */
const print = async (sql: Db) =>
  Object.fromEntries(
    await Promise.all(
      COPIED.map(async (x) => [
        x,
        (
          await sql.unsafe<{ m: string }[]>(
            `select count(*) || ':' || coalesce(md5(string_agg(j, '|' order by j)), '') m from (select (to_jsonb(r) - 'supersedes_id')::text j from desk.${x} r) q`,
          )
        )[0]!.m,
      ]),
    ),
  );
it("names every table once, and knows how each row is told apart", () => {
  expect([...COPIED, ...APART].sort()).toEqual([...all.keys()].sort());
  for (const x of COPIED) expect([x, all.get(x)!.key?.length > 0]).toEqual([x, true]);
});
it("copies everything, and afterwards only what changed", async () => {
  expect((await go()).out).toMatchObject({ failed: 0, more: false });
  expect(await print(site)).toEqual(await print(w.sql));
  expect((await go()).out).toMatchObject({ sent: 0, removed: 0 });
  await w.quote("NWS", 49.98, 50, later(5));
  await w.sql`update desk.events set title = title || ' ü "quoted" \\ ' where id = ${w.event}`;
  await w.sql`delete from desk.daily_bars where session_date = '2026-05-04'`;
  await w.sql`update desk.events set title = title where id = ${w.event}`;
  expect((await go()).out).toMatchObject({ sent: 2, removed: 3, failed: 0 });
  expect(await print(site)).toEqual(await print(w.sql));
});
it("brings back what the owner did on the website, once, with numbers that never clash", async () => {
  const note = (sql: Db, body: string) =>
    sql<{ id: string }[]>`insert into desk.annotations (event_id, kind, body, at) values (${w.event}, 'note', ${body}, ${T}) returning id`;
  const [there] = await note(site, "from the website"),
    [here] = await note(w.sql, "from this computer");
  expect(Number(there!.id)).toBeGreaterThan(1e12);
  expect(Number(here!.id)).toBeLessThan(1e6);
  expect(await go()).toMatchObject({ back: { sent: 1 }, out: { sent: 1 } });
  expect(await go()).toMatchObject({ back: { sent: 0 }, out: { sent: 0 } });
  expect((await w.sql`select body from desk.annotations order by id`).map((r) => r.body)).toEqual(["from this computer", "from the website"]);
  expect(await print(site)).toEqual(await print(w.sql));
});
it("does not overwrite a choice made on the website that has not come back yet", async () => {
  const pin = (sql: Db, reason: string) =>
    sql`insert into desk.watchlist (instrument_id, bucket, reason, added_at) select id, 'pinned', ${reason}, ${T} from desk.instruments where symbol = 'NWS' on conflict (instrument_id) do update set reason = excluded.reason`;
  await pin(w.sql, "worker");
  await pin(site, "owner");
  const [k] = await site<{ k: string }[]>`select tbl || '|' || key::text k from desk.changes`;
  expect(await carry(w.sql, site, all, { toSite: true, keep: new Set([k!.k]) })).toMatchObject({ sent: 0 });
  await go();
  await go();
  for (const sql of [w.sql, site]) expect((await sql`select reason from desk.watchlist`)[0]!.reason).toBe("owner");
});
it("keeps each side's own settings, sign-ins and locks", async () => {
  await w.sql`insert into desk.settings values ('transfer', '1', ${T}), ('sectors', '["Energy"]', ${T}) on conflict (key) do update set value = excluded.value`;
  await go();
  expect((await site`select key from desk.settings where key in ('transfer','sectors')`).map((r) => r.key)).toEqual(["sectors"]);
  expect(await w.sql`select 1 from desk.changes`).toHaveLength(0);
});
it("sets aside one row that cannot be stored, and carries the rest", async () => {
  await site`insert into desk.saved_searches (name, filter, created_at) values ('same name', '{}', ${T})`;
  await site`delete from desk.changes`;
  await w.sql`insert into desk.saved_searches (name, filter, created_at) values ('same name', '{}', ${T}), ('another', '{}', ${T}), ('third', '{}', ${T})`;
  const said: string[] = [];
  expect(await carry(w.sql, site, all, { toSite: true, log: (m) => said.push(m) })).toMatchObject({ sent: 2, failed: 1 });
  expect(said).toHaveLength(1);
  await site`delete from desk.saved_searches where name = 'same name'`;
  await site`delete from desk.changes`;
  expect(await carry(w.sql, site, all, { toSite: true })).toMatchObject({ sent: 1, failed: 0 });
});
it("trims old decisions from the copy only", async () => {
  expect([await isCopy(w.sql), await isCopy(site)]).toEqual([false, true]);
  const add = (days: number) =>
    w.sql`insert into desk.decisions (event_id, instrument_id, decided_at, state, catalyst_score, catalyst_coverage, opportunity_score, opportunity_coverage, components, features, inputs, blockers, config_id, formula_version, input_hash)
      select ${w.event}, id, ${new Date(+T - days * 86_400_000)}, 'avoid', 0, 0, 0, 0, '{}', '{}', '{}', '[]', ${w.cfg.id}, 'x', 'x' from desk.instruments where symbol = 'NWS'`;
  for (const d of [20, 10, 1]) await add(d);
  await go();
  const n = async (sql: Db) => (await sql`select 1 from desk.decisions`).length,
    before = await n(w.sql);
  expect(await n(site)).toBe(before);
  expect(await prune(site, T)).toMatchObject({ decisions: 2 });
  await go();
  expect([await n(w.sql), await n(site)]).toEqual([before, before - 2]);
  await expect(prune(w.sql, T)).rejects.toThrow("only the website's copy");
  await expect(
    w.sql.begin(async (tx) => {
      await tx`select set_config('desk.carried', '1', true)`;
      await tx`delete from desk.decisions`;
    }),
  ).rejects.toThrow("append-only");
  await expect(site`delete from desk.decisions`).rejects.toThrow("append-only");
});
