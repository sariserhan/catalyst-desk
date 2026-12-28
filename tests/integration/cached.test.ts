import { afterAll, beforeAll, expect, it } from "vitest";
import { cached, type Db } from "@/server/db";
import { testDatabase } from "./db";
let sql: Db, drop: () => Promise<void>;
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  await sql`insert into desk.settings values ('a', '1', now()), ('b', '2', now())`;
});
afterAll(() => drop());
it("downloads a list again only when its content changed", async () => {
  let reads = 0;
  const min = "a",
    get = () =>
      cached<{ key: string; value: unknown; updated_at: Date }[]>(
        sql,
        "test",
        () => {
          reads++;
          return sql`select key, value, updated_at from desk.settings where key >= ${min} and key < 'c' order by key`;
        },
        true,
      );
  const first = await get();
  expect(first.map((r) => r.value)).toEqual([1, 2]);
  expect(first[0]!.updated_at).toBeInstanceOf(Date);
  const n = reads;
  // Only the fingerprint is asked for.
  expect(await get()).toBe(first);
  expect(reads).toBe(n + 1);
  await sql`update desk.settings set value = '3' where key = 'b'`;
  expect((await get()).map((r) => r.value)).toEqual([1, 3]);
  await sql`delete from desk.settings where key = 'a'`;
  expect((await get()).map((r) => r.value)).toEqual([3]);
});
/** A list kept in the settings table, because the app may not create tables. */
const put = (from: number, to: number, name: string, price: string) =>
  sql`insert into desk.settings select 'row:' || i, jsonb_build_object('id', i, 'name', ${name}::text || i, 'price', ${sql.unsafe(price)}, 'note', case when i % 3 = 0 then null else 'n' end, 'tags', jsonb_build_array(i, 'x')), now() - i * interval '1 minute' from generate_series(${from}::int, ${to}::int) i`;
const id = () => sql`(value->>'id')::int`,
  list = () =>
    sql`select value->>'name' as name, (value->>'price')::numeric price, (value->>'price')::float8 / 3 share, updated_at at, updated_at::date::text as day, value->'tags' tags, value->>'note' note from desk.settings where key like 'row:%' order by (value->>'price')::numeric desc, ${id()}`;
const plain = (rows: readonly object[]) => rows.map((r) => ({ ...r }));
it("reads only the rows that are new, in the exact order and with the exact values", async () => {
  await put(1, 200, "company number ", "i * 1.1");
  const get = () => cached<object[]>(sql, "rows", list as never, true),
    same = async () => {
      const got = await get();
      expect(plain(got)).toEqual(plain(await list()));
      return got;
    };
  const first = await same();
  expect(first).toHaveLength(200);
  expect(await get()).toBe(first);
  const changes: [string, () => Promise<unknown>][] = [
    ["one moves to the top", async () => sql`update desk.settings set value = value || '{"price":9999}' where key = 'row:7'`],
    ["some arrive in the middle", async () => put(301, 305, "late ", "50.5")],
    ["some leave", async () => sql`delete from desk.settings where key like 'row:%' and ${id()} between 20 and 40`],
    ["all change", async () => sql`update desk.settings set value = value || '{"note":"all"}' where key like 'row:%'`],
    [
      "two look the same",
      async () =>
        sql`insert into desk.settings select 'row:' || i, '{"id":400,"name":"a twin with a long name","price":77,"tags":[],"note":""}', '2026-03-03' from generate_series(401, 402) i`,
    ],
    ["one of the two leaves", async () => sql`delete from desk.settings where key = 'row:401'`],
    ["few remain", async () => sql`delete from desk.settings where key like 'row:%' and ${id()} > 5`],
    ["none remain", async () => sql`delete from desk.settings where key like 'row:%'`],
    ["a new list", async () => put(1, 60, "again ", "i")],
  ];
  let before = first;
  for (const [what, change] of changes) {
    await change();
    const now = await same();
    expect([what, now === before]).toEqual([what, false]);
    before = now;
  }
  // An untouched row is the copy already held, so it was not sent again.
  await sql`update desk.settings set value = value || '{"price":0}' where key = 'row:60'`;
  const now = await same();
  expect(now.at(-1)).toMatchObject({ name: "again 60" });
  expect(now.filter((r) => before.includes(r))).toHaveLength(59);
});
it("reads everything again when a row changes between the two questions", async () => {
  await cached(sql, "race", list as never, true);
  const rename = (name: string) => sql`update desk.settings set value = value || ${sql.json({ name })} where key = 'row:3'`;
  await rename("the first change");
  // The row changes once more just after the codes were sent.
  let asked = 0;
  const racing = new Proxy(sql, {
    apply: (f, self, args) => {
      const text = (args[0] as { raw?: string[] })?.raw?.join("") ?? "";
      if (!text.startsWith("select left(") || asked++) return Reflect.apply(f, self, args);
      return rename("the second change").then(() => Reflect.apply(f, self, args));
    },
  });
  const got = await cached<object[]>(racing, "race", list as never, true);
  expect(asked).toBe(2);
  expect(plain(got)).toEqual(plain(await list()));
  expect(got.some((r) => (r as { name: string }).name === "the second change")).toBe(true);
});
