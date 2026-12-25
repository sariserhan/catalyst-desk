import { afterAll, beforeAll, expect, it } from "vitest";
import { applyBatch } from "@/engine/apply";
import { runCycle } from "@/engine/cycle";
import { currentConfig } from "@/engine/evaluate";
import { binaryInHold, snapshot, view } from "@/engine/market";
import type { Fetcher } from "@/providers/http";
import type { EarningsRow } from "@/providers/types";
import { tick } from "@/runner/tick";
import type { Db } from "@/server/db";
import { envSchema } from "@/server/env";
import { etInstant } from "@/domain/time";
import { testDatabase } from "./db";
/** Coming earnings dates and company links, the two inputs that were only ever present in the demo. */
let sql: Db, drop: () => Promise<void>, id: Record<string, string>;
const NOW = etInstant("2026-12-21", 11, 0),
  asked: string[] = [];
let calendar: (from: string, to: string) => object[] = () => [];
const fake: Fetcher = async (url) => {
  asked.push(url);
  const u = new URL(url),
    body = url.includes("calendar/earnings")
      ? JSON.stringify({ earningsCalendar: calendar(u.searchParams.get("from")!, u.searchParams.get("to")!) })
      : url.includes("submissions")
        ? JSON.stringify({
            filings: {
              recent: { form: ["10-K"], accessionNumber: ["0000000002-26-000001"], primaryDocument: ["r.htm"], filingDate: ["2026-02-10"] },
            },
          })
        : "<p>Our largest customer, Bigbuyer Stores, Inc., represented 30% of net sales in 2025.</p><p>Our principal competitors include Rivalmaker Holdings and other firms in Europe.</p>";
  return { status: 200, body, bytes: body.length, headers: {}, notModified: false };
};
const run = (now: Date, only: string[]) =>
  tick(sql, {
    now,
    deadline: Date.now() + 40_000,
    env: envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true", SEC_USER_AGENT: "test test@example.com", FINNHUB_API_KEY: "k" }),
    fetch: fake,
    only,
    force: true,
  });
const give = (rows: EarningsRow[], now = NOW) => applyBatch(sql, { earnings: rows, records: rows.length, bytes: 0 }, now);
const live = () =>
  sql`select s.name, c.on_date::text d, c.title, c.projected from desk.calendar_events c join desk.issuers s on s.id = c.issuer_id where c.cancelled_at is null order by 1, 2`;
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  const company = (symbol: string, name: string) => ({
    symbol,
    name: `${name} Common Stock`,
    exchange: "Nasdaq",
    securityType: "common" as const,
    bankrupt: false,
  });
  await applyBatch(
    sql,
    {
      directory: [company("SMOL", "Smallsupply Works, Inc."), company("BIGB", "Bigbuyer Stores, Inc."), company("RIVL", "Rivalmaker Holdings")],
      records: 3,
      bytes: 0,
    },
    new Date(+NOW - 86_400_000),
  );
  id = Object.fromEntries((await sql`select symbol, issuer_id from desk.instruments`).map((r) => [r.symbol, r.issuer_id]));
  await sql`update desk.issuers set cik = '0000000002' where id = ${id.SMOL!}`;
  await sql`insert into desk.watchlist (instrument_id, bucket, reason, pinned, added_at) select id, 'pinned', 't', true, ${NOW} from desk.instruments where symbol = 'SMOL'`;
}, 60_000);
afterAll(() => drop?.());

it("asks for shorter periods when an answer is cut off, and never calls an empty calendar a withdrawal", async () => {
  await give([{ symbol: "SMOL", date: "2026-12-29", when: "after" }]);
  calendar = () => [];
  expect((await run(NOW, ["finnhub_earnings"])).ran).toEqual({ finnhub_earnings: "failed:malformed" });
  expect(await live()).toHaveLength(1);
  asked.length = 0;
  // The first fortnight holds more than one answer can.
  calendar = (from, to) => {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    return from === "2026-12-21" && days === 14
      ? Array.from({ length: 1500 }, () => ({ symbol: "ZZZZ", date: from, hour: "" }))
      : from <= "2026-12-30" && to >= "2026-12-30"
        ? [{ symbol: "SMOL", date: "2026-12-30", hour: "bmo" }]
        : [];
  };
  expect((await run(NOW, ["finnhub_earnings"])).ran).toEqual({ finnhub_earnings: "ok" });
  // Nine for the weeks to come and two for results already out.
  expect(asked).toHaveLength(11);
  expect(asked.every((u) => !u.includes("token"))).toBe(true);
  // The date moved by a day, so only the new one stands.
  expect(await live()).toMatchObject([{ d: "2026-12-30", title: "Earnings report, before the market opens", projected: true }]);
});
it("blocks a new trade that would be held through earnings, and knows when the calendar has nothing", async () => {
  const cfg = await currentConfig(sql, NOW);
  await sql`update desk.connectors set last_success = ${NOW} where id = 'finnhub_earnings'`;
  const s = await snapshot(sql, NOW, cfg.params);
  expect(await binaryInHold(sql, s, id.SMOL!, cfg.params)).toMatch(/^Earnings report, before the market opens on 2026-12-30 falls inside/);
  expect(await binaryInHold(sql, s, id.BIGB!, cfg.params)).toBeNull();
  const item = (issuerId: string) => ({ instrument: { issuerId, sector: null } }) as never;
  s.dated.add(id.SMOL!);
  expect(view(s, item(id.SMOL!), { baseline: null, binary: null }).calendarCovered).toBe(true);
  expect(view(s, item(id.BIGB!), { baseline: null, binary: null }).calendarCovered).toBe(false);
  // An old answer covers nothing.
  expect((await snapshot(sql, new Date(+NOW + 40 * 3600_000), cfg.params)).dated.size).toBe(0);
});
it("prefers the company's own date, and keeps a date removed by the owner removed", async () => {
  await sql`insert into desk.calendar_events (issuer_id, kind, title, on_date, binary_risk, added_by, available_at) values (${id.SMOL!}, 'earnings', 'Smallsupply to report results', '2027-01-05', true, 'announcement', ${NOW})`;
  const rows: EarningsRow[] = [
    { symbol: "SMOL", date: "2026-12-30", when: "before" },
    { symbol: "BIGB", date: "2027-01-12", when: null },
  ];
  await give(rows);
  expect((await live()).map((r) => [r.d, r.title])).toEqual([
    ["2027-01-12", "Earnings report"],
    ["2027-01-05", "Smallsupply to report results"],
  ]);
  await sql`update desk.calendar_events set cancelled_at = ${NOW}, cancelled_by = 'owner' where title = 'Earnings report'`;
  await give(rows);
  expect((await live()).map((r) => r.d)).toEqual(["2027-01-05"]);
  // A date the provider itself dropped may come back.
  await sql`update desk.calendar_events set cancelled_at = ${NOW}, cancelled_by = 'owner' where added_by = 'announcement'`;
  await give(rows);
  expect((await live()).map((r) => r.d)).toEqual(["2026-12-30"]);
});
it("stops blocking on results due before the open only once that report is confirmed", async () => {
  await give([{ symbol: "RIVL", date: "2026-12-21", when: "before" }]);
  const cfg = await currentConfig(sql, NOW),
    s = await snapshot(sql, NOW, cfg.params);
  expect(await binaryInHold(sql, s, id.RIVL!, cfg.params)).toMatch(/Earnings report/);
  await sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_public_at, first_detected_at, last_material_at)
    values (${id.RIVL!}, 'earnings', 'q4', 'Rivalmaker reports quarterly results', 'direct', 'confirmed', 'positive', ${etInstant("2026-12-21", 7, 0)}, ${etInstant("2026-12-21", 7, 5)}, ${NOW})`;
  expect(await binaryInHold(sql, s, id.RIVL!, cfg.params)).toBeNull();
});
it("reads an annual report once, links the companies it names, and follows only what matters", async () => {
  await run(NOW, ["sec_links"]);
  const rows = await sql`select from_issuer, to_issuer, kind, status, stated_on::text, mechanism, source_url from desk.relationships order by kind`;
  expect(rows).toMatchObject([
    { from_issuer: id.RIVL, to_issuer: id.SMOL, kind: "competitor", status: "lead" },
    { from_issuer: id.BIGB, to_issuer: id.SMOL, kind: "supplier", status: "verified", stated_on: "2026-02-10" },
  ]);
  expect(rows[1]!.mechanism).toContain('names Bigbuyer Stores as a customer: "Our largest customer, Bigbuyer Stores, Inc., represented 30%');
  expect(rows[1]!.source_url).toContain("/2/000000000226000001/r.htm");
  const n = asked.length;
  expect((await run(new Date(+NOW + 60_000), ["sec_links"])).ran).toEqual({ sec_links: "unchanged" });
  expect(asked).toHaveLength(n);
  const event = (issuer: string, family: string, key: string) =>
    sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_public_at, first_detected_at, last_material_at)
      values (${issuer}, ${family}, ${key}, ${`${family} news`}, 'direct', 'confirmed', 'positive', ${NOW}, ${NOW}, ${NOW})`;
  await event(id.BIGB!, "guidance", "g");
  await event(id.BIGB!, "insider", "i");
  await event(id.RIVL!, "guidance", "g");
  const cfg = await currentConfig(sql, NOW);
  await runCycle(sql, new Date(+NOW + 120_000), cfg, { since: NOW, shadow: false });
  expect(await sql`select issuer_id, title, stage from desk.events where relation = 'second_order'`).toMatchObject([
    { issuer_id: id.SMOL, title: "Possible read-through: guidance news", stage: "unverified" },
  ]);
});
it("never undoes the owner's review", async () => {
  await sql`update desk.relationships set status = 'rejected', reviewed_at = ${NOW}`;
  const link = {
    cik: "0000000002",
    issuerId: id.BIGB!,
    kind: "customer" as const,
    name: "Bigbuyer",
    sentence: "Newer.",
    url: "https://www.sec.gov/x",
    filed: "2027-02-01",
  };
  await applyBatch(sql, { links: [link], records: 1, bytes: 0 }, NOW);
  expect((await sql`select distinct status from desk.relationships`).map((r) => r.status)).toEqual(["rejected"]);
});
