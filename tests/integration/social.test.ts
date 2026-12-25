import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { applyBatch } from "@/engine/apply";
import { etInstant } from "@/domain/time";
import type { Fetcher } from "@/providers/http";
import { lookupsLeft } from "@/runner/quota";
import { tick } from "@/runner/tick";
import type { Db } from "@/server/db";
import { envSchema } from "@/server/env";
import { testDatabase } from "./db";
/** Scarce free lookups: who goes first, and that no single day can spend the month. */
let sql: Db, drop: () => Promise<void>;
const NOW = etInstant("2026-12-22", 8, 5),
  SYMBOLS = Array.from({ length: 12 }, (_, i) => `TK${String.fromCharCode(65 + i)}`);
let asked: string[] = [];
const fake: Fetcher = async (url) => {
  asked.push(url);
  const body = url.includes("sentisense")
    ? JSON.stringify({ data: { asOf: "2026-12-22", direction: "Neutral", mentions: 10, mentionsAvg30d: 8, bySource: [] } })
    : JSON.stringify({ ticker: url.split("/").at(-1), mentions: 3 });
  return { status: 200, body, bytes: body.length, headers: {}, notModified: false };
};
const run = (now: Date, only: string[], keys = {}) =>
  tick(sql, {
    now,
    deadline: Date.now() + 40_000,
    env: envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true", ADANOS_API_KEY: "k", SENTISENSE_API_KEY: "k", ...keys }),
    fetch: fake,
    only,
  });
const symbolsAsked = () => [...new Set(asked.map((u) => /TK[A-L]/.exec(u)?.[0]))];
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  const before = new Date(+NOW - 86_400_000);
  await applyBatch(
    sql,
    {
      directory: SYMBOLS.map((symbol) => ({
        symbol,
        name: `${symbol} Works Common Stock`,
        exchange: "Nasdaq",
        securityType: "common" as const,
        bankrupt: false,
      })),
      records: 12,
      bytes: 0,
    },
    before,
  );
  // TKL is an unproven story; TKK is confirmed but pinned; the rest are confirmed and newer.
  await sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_public_at, first_detected_at, last_material_at)
    select issuer_id, 'contract', symbol, symbol, 'direct', case when symbol = 'TKL' then 'unverified' else 'confirmed' end, 'positive', ${before}, ${before}, ${before}::timestamptz + (case when symbol in ('TKK','TKL') then 0 else 60 end) * interval '1 second' from desk.instruments`;
  await sql`insert into desk.watchlist (instrument_id, bucket, reason, pinned, added_at) select id, 'pinned', 'x', true, ${before} from desk.instruments where symbol = 'TKK'`;
}, 60_000);
afterAll(() => drop?.());
beforeEach(() => void (asked = []));
it("asks SentiSense about unproven stories first, then pinned stocks, and never twice in a day", async () => {
  expect((await run(NOW, ["sentisense"])).ran.sentisense).toBe("ok");
  expect(asked).toHaveLength(4);
  expect(symbolsAsked().slice(0, 2)).toEqual(["TKL", "TKK"]);
  await run(new Date(+NOW + 60_000), ["sentisense"]);
  expect(asked).toHaveLength(4);
  for (let h = 2; h < 9; h++) await run(new Date(+NOW + h * 3600_000), ["sentisense"]);
  expect(asked).toHaveLength(12);
  expect(symbolsAsked()).toHaveLength(12);
  expect(await sql`select 1 from desk.attention where source_id = 'sentisense' and detail->>'usual' = '8'`).toHaveLength(12);
});
it("leaves SentiSense alone at night, on holidays and without a key", async () => {
  await run(etInstant("2026-12-22", 21, 0), ["sentisense"]);
  await run(etInstant("2026-12-25", 11, 0), ["sentisense"]);
  await run(etInstant("2026-12-23", 11, 0), ["sentisense"], { SENTISENSE_API_KEY: "" });
  expect(asked).toEqual([]);
});
it("spreads X and Reddit lookups over the month, but still answers the owner", async () => {
  // The clock ran on in the tests above, so the story is made fresh again.
  await sql`update desk.events set stage = 'unverified' where title = 'TKL'`;
  await sql`insert into desk.jobs (dedupe_key, kind, payload, run_after) select 'recheck:' || id, 'recheck', jsonb_build_object('eventId', id), ${NOW} from desk.events`;
  for (let i = 0; i < 12; i++) await run(new Date(+NOW + i * 120_000), ["adanos"]);
  // 240 calls less two scans of both networks on 21 or 22 trading days leaves about 150, or two pairs a day.
  expect(symbolsAsked()).toEqual(["TKL", "TKK"]);
  expect(asked).toHaveLength(4);
  await sql`update desk.jobs set priority = 0 where payload->>'eventId' = (select id::text from desk.events where title = 'TKA')`;
  await run(new Date(+NOW + 24 * 60_000), ["adanos"]);
  expect(symbolsAsked()).toEqual(["TKL", "TKK", "TKA"]);
  // A day later the leftovers are too old to matter.
  await run(new Date(+NOW + 26 * 3600_000), ["adanos"]);
  expect(await sql`select 1 from desk.jobs where kind = 'recheck' and status = 'queued'`).toHaveLength(0);
});
it("offers nothing once only the scans' share remains", async () => {
  const o = { provider: "tight", now: NOW, windowEnd: new Date(+NOW + 31 * 86_400_000) };
  expect(await lookupsLeft(sql, { ...o, cap: 240 })).toBe(2);
  expect(await lookupsLeft(sql, { ...o, cap: 90 })).toBeLessThanOrEqual(1);
  expect(await lookupsLeft(sql, { ...o, cap: 80 })).toBe(0);
});
