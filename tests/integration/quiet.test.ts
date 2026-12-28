import { afterAll, beforeAll, expect, it } from "vitest";
import { DEFAULTS } from "@/domain/config";
import { sessionsBetween } from "@/domain/time";
import { applyBatch } from "@/engine/apply";
import { evaluateEvent } from "@/engine/evaluate";
import { snapshot } from "@/engine/market";
import { bar, DAY, later, scene, T } from "./scene";
let w: Awaited<ReturnType<typeof scene>>;
beforeAll(async () => {
  w = await scene();
});
afterAll(() => w.drop());
const count = async () => (await w.sql<{ n: number }[]>`select count(*)::int n from desk.decisions where event_id = ${w.event}`)[0]!.n;
const judge = async (seconds: number, bid: number, ask: number, age = 5) => {
  const when = later(seconds);
  await w.halts(when);
  await w.quote("NWS", bid, ask, new Date(+when - age * 1000));
  return (await evaluateEvent(w.sql, w.event, await snapshot(w.sql, when, DEFAULTS), w.cfg))!;
};
it("records price changes of a blocked event every two hours, and any lasting change at once", async () => {
  await w.sql`update desk.events set stage = 'reported' where id = ${w.event}`;
  const first = await judge(60, 49.98, 50),
    n = await count();
  // A wide spread, then a stale quote: neither removes the reason it is blocked.
  expect((await judge(120, 48, 50)).decisionId).toBe(first.decisionId);
  expect((await judge(900, 49.98, 50, 600)).decisionId).toBe(first.decisionId);
  expect(await count()).toBe(n);
  const second = await judge(60 + 7200, 48, 50);
  expect(second.decisionId).not.toBe(first.decisionId);
  await w.sql`update desk.events set direction = 'negative' where id = ${w.event}`;
  const third = await judge(60 + 7260, 48, 50);
  expect(third.decisionId).not.toBe(second.decisionId);
});
it("still records every change of an event that nothing lasting blocks", async () => {
  await w.sql`update desk.events set stage = 'confirmed', direction = 'positive' where id = ${w.event}`;
  const good = await judge(60 + 7320, 49.98, 50),
    wide = await judge(60 + 7380, 48, 50);
  expect(wide.decisionId).not.toBe(good.decisionId);
});
it("continues a running volume from what is stored, and compares each stock at its own minute", async () => {
  const open = sessionsBetween(DAY, DAY)[0]!.openAt,
    at = (i: number) => new Date(+open + i * 900_000),
    total = async () =>
      (await w.sql<{ m: number; c: number }[]>`select elapsed_min m, cum_volume::int c from desk.intraday_bars where session_date = ${DAY} order by 1`).map(
        (r) => [r.m, r.c],
      );
  const before = await total(),
    [m, c] = before.at(-1)!;
  const next = m! / 15;
  await applyBatch(w.sql, { bars: [bar("NWS", at(next), 49.5, 0.002, 300, "15min")], records: 1, bytes: 0 }, at(next + 2));
  expect((await total()).at(-1)).toEqual([m! + 15, c! + 300]);
  // One interval is missing, so the total can no longer be known and nothing is stored.
  await applyBatch(w.sql, { bars: [bar("NWS", at(next + 2), 49.5, 0.002, 300, "15min")], records: 1, bytes: 0 }, at(next + 4));
  expect((await total()).at(-1)).toEqual([m! + 15, c! + 300]);
  const s = await snapshot(w.sql, T, DEFAULTS),
    nws = [...s.items.values()].find((x) => x.instrument.symbol === "NWS")!;
  expect(nws.relVolume).toBeCloseTo(3);
});
