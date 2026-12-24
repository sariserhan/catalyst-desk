import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { DEFAULTS } from "@/domain/config";
import { etInstant } from "@/domain/time";
import { applyBatch } from "@/engine/apply";
import { evaluateEvent, type currentConfig } from "@/engine/evaluate";
import { openPaper } from "@/engine/journal";
import { snapshot } from "@/engine/market";
import type { Db } from "@/server/db";
import { at, bar, DAY, later, scene, T } from "./scene";
let sql: Db, drop: () => Promise<void>, cfg: Awaited<ReturnType<typeof currentConfig>>, event: string;
let scene_: Awaited<ReturnType<typeof scene>>;
beforeAll(async () => {
  scene_ = await scene();
  ({ sql, drop, cfg, event } = scene_);
}, 60_000);
const quote: typeof scene_.quote = (...a) => scene_.quote(...a),
  halts: typeof scene_.halts = (w) => scene_.halts(w),
  step: typeof scene_.step = (w) => scene_.step(w),
  pos = () => scene_.pos();
afterAll(() => drop?.());
beforeEach(async () => {
  await sql`delete from desk.position_reviews`;
  await sql`delete from desk.alerts`;
  await sql`delete from desk.accounts where not exists (select 1 from desk.positions)`;
  await sql`insert into desk.accounts values ('owner','owner',10000,10000) on conflict do nothing`;
});
it("produces the worked example end to end, then fills only later", async () => {
  await quote("SPY", 501, 501.1, T);
  await quote("XLK", 201, 201.1, T);
  await quote("NWS", 49.98, 50, T);
  await halts(T);
  const s = await snapshot(sql, T, DEFAULTS),
    e = await evaluateEvent(sql, event, s, cfg);
  expect([...s.items.values()].find((x) => x.instrument.symbol === "NWS")!.n).toBeCloseTo(0.04, 6);
  const [d] = await sql`select blockers from desk.decisions order by id desc limit 1`;
  expect(d!.blockers).toEqual([]);
  expect(e).toMatchObject({ state: "paper_candidate", plan: { shares: 16, stop: 48.5, target: 53 } });
  const both = await Promise.all([openPaper(sql, event, s, cfg), openPaper(sql, event, s, cfg)]);
  expect(both.filter((x) => "positionId" in x)).toHaveLength(1);
  await step(later(5));
  expect((await pos()).status).toBe("pending");
  await quote("NWS", 50.0, 50.02, later(65));
  await step(later(66));
  // 25 / (50.04501 - 48.47575) = 15.93, so the fill is resized from 16 to 15.
  const p = await pos();
  expect(p).toMatchObject({ status: "open", shares: 15 });
  expect(+p.entry_at).toBe(+later(65));
  expect(Number(p.entry_price)).toBeCloseTo(50.04501, 5);
});
it("does not exit while halted, then takes the worse price after the gap", async () => {
  await sql`insert into desk.halts (symbol, instrument_id, code, halted_at, observed_at) select 'NWS', id, 'T1', ${later(100)}, ${later(100)} from desk.instruments where symbol = 'NWS'`;
  await quote("NWS", 47, 47.05, later(120));
  await step(later(121));
  expect(await pos()).toMatchObject({ status: "open", risk_state: "exit_review" });
  await sql`update desk.halts set resume_at = ${later(200)}`;
  await quote("NWS", 46, 46.05, later(210));
  await step(later(211));
  const p = await pos();
  expect(p).toMatchObject({ status: "closed", exit_reason: "stop" });
  expect(Number(p.exit_price)).toBeCloseTo(45.977, 4);
  const [a] = await sql`select cash from desk.accounts where id = 'owner'`;
  expect(Number(a!.cash)).toBeCloseTo(10_000 + Number(p.realized), 6);
  await expect(sql`update desk.fills set price = 1`).rejects.toThrow(/append-only/);
});
it("blocks re-entry the same day", async () => {
  await quote("NWS", 49.98, 50, later(300));
  await halts(later(300));
  expect(await openPaper(sql, event, await snapshot(sql, later(300), DEFAULTS), cfg)).toHaveProperty("reject");
});
it("does not let later data change an earlier view", async () => {
  const before = await snapshot(sql, T, DEFAULTS);
  await quote("NWS", 90, 91, later(900));
  await applyBatch(sql, { bars: [bar("NWS", etInstant("2026-09-15", 9, 30), 80, 0.1, 9, "day")], records: 1, bytes: 0 }, later(900));
  const id = [...before.items.values()].find((x) => x.instrument.symbol === "NWS")!.instrument.id,
    after = await snapshot(sql, T, DEFAULTS);
  expect(after.items.get(id)!.quote).toEqual(before.items.get(id)!.quote);
  expect(after.items.get(id)!.bars).toEqual(before.items.get(id)!.bars);
});
it("keeps a running volume total across separate deliveries and stops at a gap", async () => {
  const open = etInstant(DAY, 9, 30),
    one = (i: number) => bar("XLK", new Date(+open + i * 900_000), 200, 0.01, 100, "15min"),
    send = (i: number) => applyBatch(sql, { bars: [one(i)], records: 1, bytes: 0 }, at(12));
  await send(0);
  await send(1);
  await send(2);
  await send(4);
  const rows =
    await sql`select elapsed_min, cum_volume::int c from desk.intraday_bars b join desk.instruments i on i.id = b.instrument_id where i.symbol = 'XLK' order by 1`;
  expect(rows.map((r) => [r.elapsed_min, r.c])).toEqual([
    [15, 100],
    [30, 200],
    [45, 300],
  ]);
});
