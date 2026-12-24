import { afterAll, beforeAll, expect, it } from "vitest";
import { ingestDocuments, type DocumentInput } from "@/engine/ingest";
import type { Db } from "@/server/db";
import { testDatabase } from "./db";
let sql: Db, drop: () => Promise<void>;
const T0 = new Date("2026-09-16T14:00:00Z"),
  at = (min: number) => new Date(T0.getTime() + min * 60_000);
const doc = (externalId: string, title: string, o: Partial<DocumentInput> = {}): DocumentInput => ({
  externalId,
  title,
  excerpt: "",
  url: null,
  publishedAt: T0,
  publishedDate: null,
  tz: "UTC",
  ...o,
});
const one = async (table: string) => Number((await sql.unsafe(`select count(*) n from desk.${table}`))[0]!.n);
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  await sql`insert into desk.issuers (id, name, first_seen_at) values ('nw','Northwind Systems',${T0}), ('bl','Bluefin Labs',${T0})`;
  await sql`insert into desk.aliases (issuer_id, kind, value, norm, source, valid_from) values ('nw','name','Northwind Systems','northwind systems','t',${T0}), ('bl','name','Bluefin Labs','bluefin labs','t',${T0})`;
  await sql`insert into desk.sources (id, connector, name, tier) values ('soc','x','Social','social'), ('wire','x','Wire','accountable'), ('ir','x','Issuer','primary')`;
}, 60_000);
afterAll(() => drop?.());

it("collapses 50 reposts and a syndicated article to one origin and one event", async () => {
  const title = "Northwind Systems reportedly in talks to be acquired by Contoso, sources say",
    root = "https://news.example/a";
  await ingestDocuments(sql, "soc", [doc("p0", title, { url: root })], T0);
  await ingestDocuments(
    sql,
    "soc",
    Array.from({ length: 50 }, (_, i) => doc(`r${i}`, title, { url: `https://social.example/${i}`, rootUrl: `${root}?utm_source=${i}` })),
    at(5),
  );
  await ingestDocuments(sql, "wire", [doc("w1", title, { url: "https://other.example/syndicated" })], at(60));
  expect([await one("events"), await one("origin_groups"), await one("documents")]).toEqual([1, 1, 52]);
  const [e] = await sql`select stage, last_material_at, (select count(*)::int from desk.evidence where independence = 'root') as roots from desk.events`;
  expect(e!.stage).not.toBe("confirmed");
  expect(e!.roots).toBe(1);
});
it("is idempotent", async () => {
  const again = await ingestDocuments(
    sql,
    "wire",
    [doc("w1", "Northwind Systems reportedly in talks to be acquired by Contoso, sources say", { url: "https://other.example/syndicated" })],
    at(90),
  );
  expect(again).toMatchObject({ added: 0, unchanged: 1 });
});
it("applies a primary denial to that claim", async () => {
  await ingestDocuments(sql, "ir", [doc("d1", "Northwind Systems denies reports of takeover talks with Contoso", { url: "https://ir.example/d1" })], at(120));
  const [e] = await sql`select stage, direction from desk.events where issuer_id = 'nw'`;
  expect(e).toEqual({ stage: "denied", direction: "negative" });
  expect(await one("events")).toBe(1);
});
it("keeps similar but distinct contracts separate", async () => {
  await ingestDocuments(
    sql,
    "ir",
    [
      doc("c1", "Bluefin Labs awarded contract by Navy", { subject: "navy-1", counterparty: "US Navy" }),
      doc("c2", "Bluefin Labs awarded contract by Navy", {
        subject: "navy-2",
        counterparty: "US Navy",
        excerpt: "A second, separate order for radar units at another site",
      }),
    ],
    at(130),
  );
  expect(Number((await sql`select count(*) n from desk.events where issuer_id = 'bl'`)[0]!.n)).toBe(2);
});
it("stores a revision beside the original and purges deleted content", async () => {
  await ingestDocuments(sql, "ir", [doc("c1", "Bluefin Labs corrects contract value", { subject: "navy-1" })], at(200));
  const rows = await sql`select revision, title from desk.documents where external_id = 'c1' order by revision`;
  expect(rows.map((r) => r.revision)).toEqual([1, 2]);
  expect(rows[0]!.title).toContain("awarded");
  await ingestDocuments(sql, "soc", [doc("p0", "", { deleted: true })], at(210));
  expect((await sql`select title, url from desk.documents where external_id = 'p0'`)[0]).toEqual({ title: "[removed at source]", url: null });
});
it("refuses to rewrite history or reset a research database", async () => {
  await expect(sql`update desk.event_transitions set cause = 'x'`).rejects.toThrow(/append-only/);
  await expect(sql`select desk.reset_demo()`).rejects.toThrow();
  await expect(sql`update desk.app_meta set mode = 'demo'`).rejects.toThrow(/permission denied/);
});
