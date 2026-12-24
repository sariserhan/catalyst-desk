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
