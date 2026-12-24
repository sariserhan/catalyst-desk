import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { etInstant } from "@/domain/time";
import { ProviderError, type Fetcher } from "@/providers/http";
import { parsePost, relevant } from "@/runner/jetstream";
import { backoffS, tick } from "@/runner/tick";
import type { Db } from "@/server/db";
import { envSchema } from "@/server/env";
import { testDatabase } from "./db";
let sql: Db, drop: () => Promise<void>;
const NOW = etInstant("2026-12-24", 12, 45),
  fx = (f: string) => readFileSync(`tests/fixtures/${f}`, "utf8"),
  calls: string[] = [];
const bodies: [string, () => string][] = [
  ["tradehalts", () => fx("halts.xml")],
  ["nasdaqlisted", () => fx("nasdaqlisted.txt")],
  ["otherlisted", () => fx("otherlisted.txt")],
  ["apewisdom", () => fx("apewisdom.json")],
  ["newstories", () => "[1]"],
  ["/item/", () => '{"id":1,"type":"story","title":"A story","time":1766600000}'],
  ["studies", () => fx("trials.json")],
];
const fake: Fetcher = async (url) => {
  calls.push(url);
  if (url.includes("apewisdom")) throw new ProviderError("rate_limited", "rate limited", 900, 429);
  const body = bodies.find(([k]) => url.includes(k))?.[1]() ?? fx("fed.xml");
  return { status: 200, body, bytes: body.length, headers: {}, notModified: false };
};
const run = (now = NOW, env: Record<string, string> = {}, o = {}) =>
  tick(sql, { now, deadline: Date.now() + 30_000, env: envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true", ...env }), fetch: fake, ...o });
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
}, 60_000);
afterAll(() => drop?.());
it("contacts nobody until collection is enabled", async () => {
  await run(NOW, { ENABLE_COLLECTION: "false" });
  expect(calls).toEqual([]);
});
it("runs with no keys, isolates a failing source and honors Retry-After", async () => {
  const r = await run();
  expect(r.ran).toMatchObject({ halts: "ok", directory: "ok", announcements: "ok", hackernews: "ok", apewisdom: "failed:rate_limited" });
  expect(Object.keys(r.ran).some((k) => /alpaca|sec|finnhub|sam|adanos/.test(k))).toBe(false);
  const [c] = await sql`select next_due, last_success from desk.connectors where id = 'apewisdom'`;
  expect(+c!.next_due - +NOW).toBeGreaterThanOrEqual(900_000);
  expect(c!.last_success).toBeNull();
  expect(Number((await sql`select count(*) n from desk.instruments`)[0]!.n)).toBeGreaterThan(20);
});
it("a duplicate tick repeats nothing", async () => {
  const n = calls.length,
    d = (await sql`select count(*) n from desk.documents`)[0]!.n;
  const r = await run(new Date(+NOW + 5_000));
  expect(r.ran).toEqual({});
  expect(calls).toHaveLength(n);
  expect((await sql`select count(*) n from desk.documents`)[0]!.n).toBe(d);
});
it("allows one runner", async () => {
  const r = await Promise.all([run(NOW, {}, { holder: "a" }), run(NOW, {}, { holder: "b" })]);
  expect(r.filter((x) => x.skipped)).toHaveLength(1);
});
it("records downtime", async () => {
  await run(new Date(+NOW + 3600_000));
  expect(await sql`select 1 from desk.coverage_gaps where stream = 'runner'`).toHaveLength(1);
});
it("stops nonessential collection at the storage cap and says so", async () => {
  const r = await run(
    new Date(+NOW + 2 * 86_400_000),
    {},
    { env: { ...envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true" }), DB_BUDGET_MB: 1 } },
  );
  expect(r.ran).toEqual({});
  expect(await sql`select 1 from desk.alerts where kind = 'storage' and severity = 'urgent'`).toHaveLength(1);
});
it("backs off", () => {
  expect(backoffS(1, 0, 0.5)).toBe(60);
  expect(backoffS(20, 0, 0.5)).toBe(21_600);
  expect(backoffS(1, 900, 0.5)).toBe(900);
});
it("filters the social stream before storage", () => {
  const f = (text: string, operation = "create") =>
      parsePost(
        JSON.stringify({
          payload: { did: "did:plc:a", seq: 1, time: "2026-12-24T18:32:30Z", operation, collection: "app.bsky.feed.post", rkey: "x1", record: { text } },
        }),
      )!,
    al = [{ issuerId: "n", kind: "symbol", norm: "nws" }];
  expect(relevant(f("good morning"), al)).toBeNull();
  expect(relevant(f("watching $NWS"), al)).toMatchObject({ issuerIds: ["n"] });
  expect(relevant(f("", "delete"), al)).toMatchObject({ deleted: true });
  expect(parsePost("<html>")).toBeNull();
});
