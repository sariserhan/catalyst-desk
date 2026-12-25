import { afterAll, beforeAll, expect, it } from "vitest";
import { etInstant } from "@/domain/time";
import { applyBatch } from "@/engine/apply";
import type { Fetcher } from "@/providers/http";
import { tick } from "@/runner/tick";
import type { Db } from "@/server/db";
import { envSchema } from "@/server/env";
import { board, dayMovers, headlines, largest, lists, reports } from "@/server/market";
import { testDatabase } from "./db";
let sql: Db, drop: () => Promise<void>;
const NOW = etInstant("2026-12-22", 18, 0),
  SYMBOLS = ["BIGA", "BIGAX", "MIDB", "TINY", "UNKN"];
const asked: string[] = [];
const fake: Fetcher = async (url) => {
  asked.push(url);
  const want = new URL(url).searchParams.get("symbols")!.split(","),
    body = JSON.stringify(
      Object.fromEntries(want.map((s, i) => [s, { dailyBar: { c: 100 + i, t: "2026-12-22T05:00:00Z" }, prevDailyBar: { c: 100, t: "2026-12-21T05:00:00Z" } }])),
    );
  return { status: 200, body, bytes: body.length, headers: {}, notModified: false };
};
const run = (now: Date) =>
  tick(sql, {
    now,
    deadline: Date.now() + 40_000,
    env: envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true", ALPACA_API_KEY_ID: "k", ALPACA_API_SECRET_KEY: "k" }),
    fetch: fake,
    only: ["alpaca_market"],
  });
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  const before = etInstant("2026-12-22", 9, 0);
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
      records: 5,
      bytes: 0,
    },
    before,
  );
  const [big] = await sql`select issuer_id from desk.instruments where symbol = 'BIGA'`;
  await sql`update desk.instruments set issuer_id = ${big!.issuer_id} where symbol = 'BIGAX'`;
  await sql`update desk.issuers s set market_cap = x.cap from (values ('BIGA', 900), ('MIDB', 300), ('TINY', 5)) x(symbol, cap), desk.instruments i where i.symbol = x.symbol and s.id = i.issuer_id`;
  const bars = (symbol: string, last: number, volume: number) =>
    ["2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"].map((d, k) => {
      const c = k === 3 ? last : 10;
      return {
        symbol,
        start: etInstant(d, 9, 30),
        open: c,
        high: c,
        low: c,
        close: c,
        volume: k === 3 ? volume : 100,
        feed: "sip",
        adjustment: "split",
        timeframe: "day" as const,
      };
    });
  await applyBatch(sql, { bars: [...bars("BIGA", 12, 100), ...bars("MIDB", 9, 700), ...bars("TINY", 10, 100)], records: 0, bytes: 0 }, NOW);
  await sql`insert into desk.calendar_events (issuer_id, kind, title, on_date, projected, binary_risk, added_by, available_at)
    select i.issuer_id, 'earnings', 'Earnings report', '2026-12-29', true, true, 'finnhub', ${before} from desk.instruments i where symbol in ('BIGA','MIDB','TINY')`;
}, 60_000);
afterAll(() => drop?.());
it("lists each large company once, the most valuable first", async () => {
  expect((await largest(sql, 2)).map((x) => x.symbol)).toEqual(["BIGA", "MIDB"]);
});
it("reads prices once after the close and then leaves the service alone", async () => {
  expect((await run(NOW)).ran.alpaca_market).toBe("ok");
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(/BIGA%2CMIDB%2CTINY&feed=delayed_sip$/);
  expect((await run(new Date(+NOW + 3600_000))).ran.alpaca_market).toBe("unchanged");
  expect(asked).toHaveLength(1);
  // During trading it reads again, and once more after that day's close.
  await run(etInstant("2026-12-23", 11, 0));
  await run(etInstant("2026-12-23", 12, 0));
  await run(etInstant("2026-12-23", 17, 0));
  expect((await run(etInstant("2026-12-23", 18, 0))).ran.alpaca_market).toBe("unchanged");
  expect(asked).toHaveLength(4);
  const now = etInstant("2026-12-23", 18, 5),
    b = (await board(sql, await lists(sql, now, ["market:now"])))!;
  expect(b.tiles.map((t) => [t.symbol, t.group, t.size])).toEqual([
    ["BIGA", "Other", 900],
    ["MIDB", "Other", 300],
    ["TINY", "Other", 5],
  ]);
  expect(b.funds[0]).toMatchObject({ symbol: "SPY", change: 0, group: "index" });
});
it("finds what rose, what fell and what traded more than normal", async () => {
  const m = (await dayMovers(sql, NOW))!;
  expect(m).toMatchObject({ day: "2026-12-22", rose: 1, fell: 1, same: 1 });
  expect(m.up.map((x) => [x.symbol, +x.change.toFixed(2)])).toEqual([["BIGA", 0.2]]);
  expect(m.down[0]).toMatchObject({ symbol: "MIDB", story: null });
  expect(m.busy.map((x) => [x.symbol, x.busy])).toEqual([["MIDB", 7]]);
  // The clock decides what is known, so nothing from later is shown.
  expect(await dayMovers(sql, etInstant("2026-12-22", 8, 0))).toBeNull();
});
it("never offers a routine ownership form as the reason for a move", async () => {
  const add = async (title: string, minute: number) => {
    const at = etInstant("2026-12-22", 12, minute);
    await sql`with e as (insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_public_at, first_detected_at, last_material_at)
        select issuer_id, 'contract', ${title}, ${title}, 'direct', 'confirmed', 'positive', ${at}, ${at}, ${at} from desk.instruments where symbol = 'MIDB' returning id)
      insert into desk.decisions (event_id, instrument_id, decided_at, state, catalyst_score, catalyst_coverage, opportunity_score, opportunity_coverage, components, features, inputs, blockers, config_id, formula_version, input_hash)
        select e.id, i.id, ${at}, 'no_setup', 0, 0, 0, 0, '{}', '{}', '{}', '[]', (select min(id) from desk.configs), 'x', ${title} from e, desk.instruments i where i.symbol = 'MIDB'`;
  };
  await add("Form Energy signs a contract", 1);
  await add("Form 4: Pat reports a transaction", 2);
  await add("SCHEDULE 13D/A filed by Midb", 3);
  expect((await dayMovers(sql, NOW))!.down[0]!.story!.title).toBe("Form Energy signs a contract");
});
it("lists results dates by day and value, and no headline without a company", async () => {
  expect((await reports(sql, NOW, 14, 2)).map((r) => [r.symbol, r.on_date])).toEqual([
    ["BIGA", "2026-12-29"],
    ["MIDB", "2026-12-29"],
  ]);
  expect((await reports(sql, NOW, 14, 2, 500)).map((r) => r.symbol)).toEqual(["BIGA"]);
  expect(await headlines(sql, NOW, "news")).toEqual([]);
});
