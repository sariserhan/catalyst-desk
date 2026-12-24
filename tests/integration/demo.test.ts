import { afterAll, beforeAll, expect, it } from "vitest";
import { companies, START } from "@/demo/market";
import { advanceTo, clock, nextEventAt, resetDemo, seedDemo } from "@/demo/sim";
import { etInstant } from "@/domain/time";
import { currentConfig } from "@/engine/evaluate";
import { openPaper } from "@/engine/journal";
import { snapshot } from "@/engine/market";
import type { Db } from "@/server/db";
import { testDatabase } from "./db";
let sql: Db, drop: () => Promise<void>;
beforeAll(async () => {
  ({ sql, drop } = await testDatabase("demo"));
  await seedDemo(sql, () => {}, "2026-09-14");
  await sql`select desk.save_demo_base()`;
}, 60_000);
afterAll(() => drop?.());
const latest = async (i: number, title = "") =>
  (
    await sql`select d.*, e.stage from desk.decisions d join desk.instruments i on i.id = d.instrument_id join desk.events e on e.id = d.event_id where i.symbol = ${companies[i]!.symbol} and e.title like ${`%${title}%`} order by d.id desc limit 1`
  )[0]!;
it("shows each kind of situation honestly", async () => {
  const lead = await latest(0);
  expect(lead.state).toBe("paper_candidate");
  expect(lead.features.relVolume).toBeGreaterThan(1.8);
  expect(lead.features.relVolume).toBeLessThan(3);
  expect((await latest(1)).state).toBe("extended");
  expect((await latest(2)).state).toBe("watching");
  expect((await latest(3)).components.catalyst[0]).toMatchObject({ key: "significance", credit: null });
  expect(await latest(5, "read-through")).toMatchObject({ state: "watching" });
  expect(
    await sql`select 1 from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id where i.symbol = ${companies[6]!.symbol} and relation = 'second_order'`,
  ).toHaveLength(0);
  expect(
    (await sql`select count(distinct origin_group_id)::int n from desk.documents where title like '%reportedly in talks to be acquired by a larger%'`)[0]!.n,
  ).toBe(1);
});
it("walks from candidate to delayed fill to adverse news, then restores", async () => {
  const cfg = await currentConfig(sql, START),
    id = (await latest(0)).event_id,
    count = async () => Number((await sql`select count(*) n from desk.decisions`)[0]!.n),
    n0 = await count();
  expect(await openPaper(sql, id, await snapshot(sql, START, cfg.params), cfg)).toHaveProperty("positionId");
  await advanceTo(sql, await nextEventAt(sql));
  const [p] = await sql`select * from desk.positions where account_id = 'owner' order by id desc limit 1`;
  expect(p!.status).toBe("open");
  expect(+p!.entry_at).toBeGreaterThanOrEqual(+START + 60_000);
  await advanceTo(sql, etInstant("2026-09-16", 11, 25));
  expect((await latest(2)).state).toBe("avoid");
  await advanceTo(sql, etInstant("2026-09-17", 10, 40));
  expect((await latest(0, "awarded")).state).toBe("avoid");
  const [q] = await sql`select status, risk_state from desk.positions where id = ${p!.id}`;
  expect(q!.status === "closed" || q!.risk_state === "exit_review").toBe(true);
  await resetDemo(sql);
  expect(+(await clock(sql))!.now_at).toBe(+START);
  expect(await count()).toBe(n0);
  await sql`insert into desk.saved_searches (name, filter, created_at) values ('x', '{}', now())`;
});
