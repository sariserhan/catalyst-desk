import { afterAll, beforeAll, expect, it } from "vitest";
import { etInstant } from "@/domain/time";
import { applyBatch } from "@/engine/apply";
import { currentConfig, evaluateEvent } from "@/engine/evaluate";
import { snapshot } from "@/engine/market";
import type { Fetcher } from "@/providers/http";
import { tick } from "@/runner/tick";
import { search } from "@/server/queries";
import type { Db } from "@/server/db";
import { envSchema } from "@/server/env";
import { testDatabase } from "./db";
/** Trials arrive by the hundred on the first day. Only a later change is news. */
let sql: Db, drop: () => Promise<void>;
const NOW = etInstant("2026-12-22", 9, 0),
  day = (n: number) => new Date(+NOW + n * 86_400_000);
const asked: string[] = [];
let status = "RECRUITING";
const fake: Fetcher = async (url) => {
  asked.push(new URL(url).searchParams.get("query.lead")!);
  const study = (n: number, s: string) => ({
      protocolSection: {
        // The study's own name holds words that would otherwise read as a takeover and a denial.
        identificationModule: { nctId: `NCT0000000${n}`, briefTitle: "Acquisition of Immunity in Adults Denied Earlier Care" },
        statusModule: { overallStatus: s, primaryCompletionDateStruct: { date: "2027-03-31" }, lastUpdatePostDateStruct: { date: "2026-12-20" } },
        sponsorCollaboratorsModule: { leadSponsor: { name: "Curewell Therapeutics, Inc." } },
      },
      hasResults: false,
    }),
    body = JSON.stringify({ studies: [study(1, status), study(2, "COMPLETED")] });
  return { status: 200, body, bytes: body.length, headers: {}, notModified: false };
};
const run = (now: Date) =>
  tick(sql, {
    now,
    deadline: Date.now() + 40_000,
    env: envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true" }),
    fetch: fake,
    only: ["clinicaltrials"],
  });
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  const row = (symbol: string, name: string) => ({
    symbol,
    name: `${name} Common Stock`,
    exchange: "Nasdaq",
    securityType: "common" as const,
    bankrupt: false,
  });
  await applyBatch(sql, { directory: [row("CURE", "Curewell Therapeutics, Inc."), row("CRWD", "Shieldworks, Inc.")], records: 2, bytes: 0 }, day(-1));
  await sql`update desk.issuers set sector = 'Healthcare', industry = 'SIC 2836' where name like 'Curewell%'`;
  await sql`insert into desk.watchlist (instrument_id, bucket, reason, pinned, added_at) select id, 'pinned', 'x', true, ${day(-1)} from desk.instruments`;
}, 60_000);
afterAll(() => drop?.());
it("records trials quietly, then reports a change once, as a regulatory story", async () => {
  expect((await run(NOW)).ran.clinicaltrials).toBe("ok");
  expect(asked).toEqual(["curewell therapeutics"]);
  expect(await sql`select 1 from desk.documents where source_id = 'clinicaltrials'`).toHaveLength(2);
  expect(await sql`select 1 from desk.events`).toHaveLength(0);
  expect(await sql`select 1 from desk.calendar_events`).toHaveLength(0);
  status = "TERMINATED";
  await run(day(1));
  await run(day(2));
  expect(asked).toHaveLength(3);
  const events = await sql`select title, family, stage, direction from desk.events`;
  expect([...events]).toEqual([
    {
      title: "Clinical trial update: status changed from recruiting to terminated. Acquisition of Immunity in Adults Denied Earlier Care",
      family: "regulatory",
      stage: "confirmed",
      direction: "negative",
    },
  ]);
});
it("finds a story by the narrower industry", async () => {
  await sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_detected_at, last_material_at)
    select issuer_id, 'contract', 'k', 'Shieldworks wins a contract', 'direct', 'confirmed', 'positive', ${NOW}, ${NOW} from desk.instruments where symbol = 'CRWD'`;
  // Search lists stories once they have been judged.
  const cfg = await currentConfig(sql, day(2)),
    s = await snapshot(sql, day(2), cfg.params);
  for (const e of await sql<{ id: number }[]>`select id::int from desk.events`) await evaluateEvent(sql, e.id, s, cfg);
  const found = async (sector: string[]) => (await search(sql, day(2), { sector })).map((c) => c.symbol).sort();
  expect(await found(["Cybersecurity"])).toEqual(["CRWD"]);
  expect(await found(["Biotech"])).toEqual(["CURE"]);
  expect(await found(["Cybersecurity", "Healthcare"])).toEqual(["CRWD", "CURE"]);
  expect(await found(["Space"])).toEqual([]);
});
