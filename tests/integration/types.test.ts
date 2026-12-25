import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import { applyBatch, plainName } from "@/engine/apply";
import { nameKey, matchIssuers } from "@/domain/identity";
import { eligibility } from "@/domain/measures";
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
  ASML: "ASML Holding N.V. - New York Registry Shares",
};
const directory = (day: number, over: Record<string, string> = {}) =>
  applyBatch(
    sql,
    {
      directory: Object.entries(NAMES).map(([symbol, name]) => ({
        symbol,
        name,
        exchange: "NYSE",
        securityType: over[symbol] ?? (symbol === "ASML" ? "adr" : "unknown"),
        bankrupt: false,
      })),
      records: 8,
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
const settled = { V: "common", TSM: "adr", AEXA: "unknown", ODDS: "unknown", GAIN: "unknown", MINE: "fund", LATE: "unknown", ASML: "adr" };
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
    { norm: "asml" },
    { norm: "taiwan semiconductor" },
    { norm: "taiwan semiconductor manufacturing" },
    { norm: "tsmc" },
    { norm: "visa" },
  ]);
});
it("does not trust the value of a foreign company, which may be in local money", async () => {
  await applyBatch(sql, { caps: ["V", "ASML"].map((symbol) => ({ symbol, value: 9e11, asOf: "2026-12-02" })), records: 2, bytes: 0 }, at(2));
  expect(
    await sql`select i.symbol, s.market_cap::float cap, s.market_cap_as_of::text as_of from desk.issuers s join desk.instruments i on i.issuer_id = s.id where i.symbol in ('V','ASML') order by 1`,
  ).toMatchObject([
    { symbol: "ASML", cap: null, as_of: "2026-12-02" },
    { symbol: "V", cap: 9e11 },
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
      "America Movil, S.A.B. de C.V. American Depositary Shares (each representing the right to receive twenty (20) Series B Shares",
      "Cemex, S.A.B. de C.V. Sponsored ADR",
      "ADS-TEC ENERGY PLC",
      "Koninklijke Philips N.V. NY Registry Shares",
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
    "America Movil, S.A.B. de C.V.",
    "Cemex, S.A.B. de C.V.",
    "ADS-TEC ENERGY PLC",
    "Koninklijke Philips N.V.",
  ]);
});
it("finds AT&T by its ticker or full name, not in other people's words", () => {
  const aliases = [
      { issuerId: "att", kind: "name", norm: "at t" },
      { issuerId: "att", kind: "symbol", norm: "t" },
      { issuerId: "att", kind: "name", norm: "att" },
    ],
    status = (text: string) => matchIssuers(text, aliases)[0]?.status;
  expect(
    ["AT&T Inc. raises its dividend", "AT&T (T) raises its dividend", "Goldman raises its AT&T target", "A look at T. Rowe Price funds"].map(status),
  ).toEqual(["linked", "linked", "linked", "quarantined"]);
});
it("knows a foreign company by the name headlines use", () => {
  expect(
    [
      "ASML Holding N.V.",
      "Cemex, S.A.B. de C.V.",
      "Equinor ASA",
      "Genmab A/S",
      "Eco Wave Power Global AB (publ)",
      "Se",
      "On AG",
      "Novo Nordisk A/S",
      "Spotify Technology S.A.",
      "Visa Inc.",
    ].map(nameKey),
  ).toEqual(["asml", "cemex", "equinor", "genmab", "eco wave power global", "se", "on ag", "novo nordisk", "spotify technology", "visa"]);
});
it("lets a foreign company through every check an American one passes, and nothing that is not a share of a company", () => {
  const bars = Array.from({ length: 80 }, (_, i) => ({ date: `d${i}`, open: 100, high: 102, low: 99, close: 100, volume: 5_000_000 })),
    judge = (securityType: string, volume = 1) =>
      eligibility(
        {
          bars: bars.map((b) => ({ ...b, volume: b.volume * volume })),
          securityType,
          issuerStatus: "active",
          active: true,
          tradable: true,
          unresolvedAction: false,
          consolidated: true,
        },
        { minSessions: 60, minPrice: 10, minDollarVolume: 50_000_000 },
      );
  expect(["common", "adr", "fund", "unit", "warrant", "preferred", "right", "note", "unknown"].filter((t) => judge(t).eligible)).toEqual(["common", "adr"]);
  expect(judge("adr", 0.01).reasons).toEqual(["dollar volume below minimum"]);
});
it("shortens the names already on file and retires the long ones, but not a name that would say nothing", async () => {
  const [v] = await sql`select issuer_id from desk.instruments where symbol = 'V'`,
    file = await readFile("migrations/0010_names_without_legal_forms.sql", "utf8");
  await sql`insert into desk.aliases (issuer_id, kind, value, norm, source, valid_from) select ${v!.issuer_id}, 'name', n, n, 'directory', ${at(1)} from unnest(${["novo nordisk a s", "fomento mexicano s a b de c v", "on ag", "visa usa"]}::text[]) n`;
  await sql.begin((tx) => tx.unsafe(file));
  const live = await sql`select norm from desk.aliases where issuer_id = ${v!.issuer_id} and kind = 'name' and valid_to is null order by 1`;
  expect(live.map((r) => r.norm)).toEqual(["fomento mexicano", "novo nordisk", "on ag", "visa", "visa usa"]);
});
it("links a headline that says TSMC, but not everyday words that are also a company", () => {
  const alias = (norm: string) => ({ issuerId: norm, kind: "name", norm }),
    all = ["tsmc", "here", "up fintech"].map(alias),
    linked = (text: string) => matchIssuers(text, all).flatMap((m) => (m.status === "linked" ? [m.issuerId] : []));
  expect(linked("TSMC raises its spending plan")).toEqual(["tsmc"]);
  expect(linked("Here stock pickers are propping up fintech")).toEqual([]);
  // Too common to ask about, unless the ticker is there as well.
  expect(matchIssuers("Here's why the market fell", all)).toEqual([]);
  expect(matchIssuers("Here Group (HERE) opens a store", [...all, { issuerId: "here", kind: "symbol", norm: "here" }])[0]).toMatchObject({ status: "linked" });
  // The parent is not credited with its subsidiary's news.
  expect(matchIssuers("Brookfield Renewable slips", [alias("brookfield")])[0]?.status).toBe("quarantined");
});
it("takes a ticker from $T, not from a formula or a swear word", () => {
  const t = [{ issuerId: "att", kind: "symbol", norm: "t" }],
    other = [{ issuerId: "nvda", kind: "symbol", norm: "nvda" }];
  expect(["Buying $T today", "$T, $VZ up"].map((x) => matchIssuers(x, t).length)).toEqual([1, 1]);
  expect(["off-shell $t\\bar{t}$ production", "at time $t the", "HOLY S#$T!!!"].map((x) => matchIssuers(x, t).length)).toEqual([0, 0, 0]);
  expect(matchIssuers("loading up on $nvda", other)).toHaveLength(1);
});
