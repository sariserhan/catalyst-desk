import { afterAll, beforeAll, expect, it } from "vitest";
import { DEFAULTS } from "@/domain/config";
import { evaluateEvent, evaluateEvents } from "@/engine/evaluate";
import { ingestDocuments } from "@/engine/ingest";
import { snapshot } from "@/engine/market";
import { scene, T } from "./scene";
let w: Awaited<ReturnType<typeof scene>>;
beforeAll(async () => {
  w = await scene();
});
afterAll(() => w.drop());
const doc = (externalId: string, title: string) => ({
  externalId,
  title,
  excerpt: "",
  url: null,
  publishedAt: null,
  publishedDate: null,
  tz: null,
});
it("reads a feed again without storing anything, and still notices one corrected item", async () => {
  const [src] = await w.sql<{ id: string }[]>`select id from desk.sources order by id limit 1`,
    feed = [doc("a", "First item"), doc("b", "Second item"), doc("c", "Third item")],
    run = (docs: typeof feed) => ingestDocuments(w.sql, src!.id, docs, T);
  expect(await run(feed)).toMatchObject({ added: 3, unchanged: 0 });
  expect(await run(feed)).toMatchObject({ added: 0, unchanged: 3 });
  expect(await run([feed[0]!, doc("b", "Second item, corrected"), feed[2]!])).toMatchObject({ added: 1, unchanged: 2 });
  // Back to the first wording is a change again, and the same item twice in one feed is taken in order.
  expect(await run([feed[1]!, doc("b", "Second item, corrected")])).toMatchObject({ added: 2, unchanged: 0 });
  const [n] = await w.sql`select count(*)::int n, max(revision) r from desk.documents where source_id = ${src!.id} and external_id = 'b'`;
  expect(n).toMatchObject({ n: 4, r: 4 });
});
it("judges events the same together as one at a time", async () => {
  const s = await snapshot(w.sql, T, DEFAULTS),
    ids = (await w.sql<{ id: string }[]>`select id from desk.events order by id`).map((e) => e.id);
  const together = await evaluateEvents(w.sql, ids, s, w.cfg),
    alone = [];
  for (const id of ids) alone.push(await evaluateEvent(w.sql, id, s, w.cfg));
  expect(together.length).toBeGreaterThan(0);
  expect(together).toEqual(alone.filter(Boolean));
});
it("keeps daily prices in step when one stock changes, appears or loses its history", async () => {
  const closes = async () => new Map([...(await snapshot(w.sql, T, DEFAULTS)).items].map(([id, m]) => [id, m.bars.map((b) => `${b.date} ${b.close}`)])),
    stored = async () => {
      const s = await snapshot(w.sql, T, DEFAULTS),
        dates = [...s.items.values()].flatMap((m) => m.bars.map((b) => b.date)).sort(),
        rows = await w.sql<{ id: string; d: string; c: number }[]>`select instrument_id id, session_date::text d, close::float c from desk.daily_bars
          where session_date between ${dates[0]!} and ${dates.at(-1)!} and available_at <= ${T} and not imported and adjustment = 'split' order by instrument_id, session_date`;
      return Map.groupBy(rows, (r) => r.id);
    },
    check = async () => {
      const got = await closes();
      for (const [id, rows] of await stored()) expect(got.get(id)).toEqual(rows.map((r) => `${r.d} ${r.c}`));
    };
  await check();
  const [one, two] = (await w.sql<{ id: string }[]>`select distinct instrument_id id from desk.daily_bars order by 1`).map((r) => r.id);
  await w.sql`update desk.daily_bars set close = high where instrument_id = ${one!}`;
  await check();
  await w.sql`delete from desk.daily_bars where instrument_id = ${two!}`;
  await check();
  expect((await closes()).get(two!) ?? []).toEqual([]);
});
