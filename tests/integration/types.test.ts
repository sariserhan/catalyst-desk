import { afterAll, beforeAll, expect, it } from "vitest";
import { applyBatch, plainName } from "@/engine/apply";
import { matchIssuers } from "@/domain/identity";
import type { Db } from "@/server/db";
import { testDatabase } from "./db";
/** Listings whose exchange name does not say what kind of share they are. */
let sql: Db, drop: () => Promise<void>;
const at = (day: number) => new Date(Date.UTC(2026, 11, day, 12));
const NAMES: Record<string, string> = {
  V: "Visa Inc.",
  TSM: "Taiwan Semiconductor Manufacturing Company Ltd.",
  AEXA: "American Exceptionalism Acquisition Corp. A",
  ODDS: "Quiet Harbor Holdings",
  GAIN: "Gladstone Investment Corporation",
  MINE: "Owner Reviewed Inc.",
  LATE: "Late Industry Inc.",
};
const directory = (day: number, over: Record<string, string> = {}) =>
  applyBatch(
    sql,
    {
      directory: Object.entries(NAMES).map(([symbol, name]) => ({ symbol, name, exchange: "NYSE", securityType: over[symbol] ?? "unknown", bankrupt: false })),
      records: 7,
      bytes: 0,
    },
    at(day),
  );
const say = (types: Record<string, string | null>, day: number) =>
  applyBatch(sql, { types: Object.entries(types).map(([symbol, type]) => ({ symbol, type })), records: 1, bytes: 0 }, at(day));
const types = async () =>
  Object.fromEntries(
    (await sql<{ symbol: string; t: string }[]>`select symbol, security_type t from desk.instruments order by symbol`).map((r) => [r.symbol, r.t]),
  );
const settled = { V: "common", TSM: "adr", AEXA: "unknown", ODDS: "unknown", GAIN: "unknown", MINE: "fund", LATE: "unknown" };
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
  await directory(1);
  await sql`update desk.issuers s set cik = i.symbol, industry = case i.symbol when 'GAIN' then 'Not assigned' when 'LATE' then null else 'SIC 7389' end,
    kind = case i.symbol when 'ODDS' then 'spac' else 'operating' end from desk.instruments i where i.issuer_id = s.id`;
  await sql`insert into desk.type_exceptions select id, 'fund', 'read the prospectus', ${at(1)} from desk.instruments where symbol = 'MINE'`;
  await sql`update desk.instruments set security_type = 'fund' where symbol = 'MINE'`;
}, 60_000);
afterAll(() => drop?.());
it("settles what a second source states, but never a shell, an investment company or the owner's own review", async () => {
  await say({ V: "common", TSM: "adr", AEXA: "common", ODDS: "common", GAIN: "common", MINE: "common", LATE: "common" }, 2);
  expect(await types()).toEqual(settled);
  expect(await sql`select a.norm from desk.aliases a join desk.instruments i on i.issuer_id = a.issuer_id where a.kind = 'name' order by 1`).toMatchObject([
    { norm: "visa" },
  ]);
});
it("survives the daily exchange file, which still does not say", async () => {
  await directory(3);
  expect(await types()).toEqual(settled);
});
it("accepts common stock once the SEC's industry code arrives, and drops it when the code means a shell", async () => {
  await applyBatch(sql, { profiles: [{ cik: "LATE", sic: "3674" }], records: 1, bytes: 0 }, at(3));
  expect((await types()).LATE).toBe("common");
  await applyBatch(sql, { profiles: [{ cik: "LATE", sic: "6770" }], records: 1, bytes: 0 }, at(3));
  expect((await types()).LATE).toBe("unknown");
});
it("is unresolved again when nothing is stated any more, and the exchange's own word replaces it", async () => {
  await say({ V: null }, 4);
  expect((await types()).V).toBe("unknown");
  await say({ V: "common" }, 4);
  await directory(5, { V: "preferred" });
  await say({ V: "common" }, 5);
  expect(await sql`select security_type, stated_type from desk.instruments where symbol = 'V'`).toMatchObject([
    { security_type: "preferred", stated_type: null },
  ]);
});
it("keeps words about the shares out of a company's name", () => {
  expect(
    [
      "Arcos Dorados Holdings Inc. Class A Shares",
      "Brookfield Asset Management Inc Class A Limited Voting Shares",
      "D/B/A Compass Diversified Holdings Shares of Beneficial Interest",
      "EagleRock Land, LLC Class A shares representing limited liability company interests",
      "Hess Midstream LP Class A Representing Limited Partner Interests",
      "Travel   Leisure Co. Common  Stock",
      "NextBoat Inc. Common Stcok",
      "Orion Group Holdings, Inc. Common",
      "W. P. Carey Inc. REIT",
      "Star Holdings",
    ].map(plainName),
  ).toEqual([
    "Arcos Dorados Holdings Inc.",
    "Brookfield Asset Management Inc",
    "Compass Diversified Holdings",
    "EagleRock Land, LLC",
    "Hess Midstream LP",
    "Travel   Leisure Co.",
    "NextBoat Inc.",
    "Orion Group Holdings, Inc.",
    "W. P. Carey Inc.",
    "Star Holdings",
  ]);
});
it("finds AT&T by its ticker or full name, not in other people's words", () => {
  const aliases = [
      { issuerId: "att", kind: "name", norm: "at t" },
      { issuerId: "att", kind: "symbol", norm: "t" },
    ],
    status = (text: string) => matchIssuers(text, aliases)[0]?.status;
  expect(["AT&T Inc. raises its dividend", "AT&T (T) raises its dividend", "A look at T. Rowe Price funds"].map(status)).toEqual([
    "linked",
    "linked",
    "quarantined",
  ]);
});
