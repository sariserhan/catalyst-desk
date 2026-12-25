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
