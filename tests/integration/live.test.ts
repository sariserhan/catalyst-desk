import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { etInstant } from "@/domain/time";
import { applyBatch } from "@/engine/apply";
import { ingestDocuments, MATCHING, recheckMatches } from "@/engine/ingest";
import { ProviderError, type Fetcher } from "@/providers/http";
import { registerSources, tick } from "@/runner/tick";
import { connect, recordTransfer, type Db } from "@/server/db";
import { envSchema } from "@/server/env";
import { testDatabase } from "./db";
/** Faults found on the first day of live collection. */
let sql: Db, drop: () => Promise<void>, url: string;
const NOW = etInstant("2026-12-24", 12, 45),
  later = (min: number) => new Date(+NOW + min * 60_000),
  fx = (f: string) => readFileSync(`tests/fixtures/${f}`, "utf8"),
  calls: string[] = [];
const story = (o: object) => JSON.stringify({ type: "story", time: 1798134000, ...o });
const fake: Fetcher = async (url) => {
  calls.push(url);
  // The largest filers' listing is too slow, so the full file is read instead.
  if (url.includes("CIK=0001344154")) throw new ProviderError("timeout", "request timed out");
  if (url.includes("submissions/CIK0001344154")) return { status: 200, body: '{"sic":"5812"}', bytes: 14, headers: {}, notModified: false };
  const body = url.includes("nasdaqlisted")
    ? fx("nasdaqlisted.txt")
    : url.includes("otherlisted")
      ? fx("otherlisted.txt")
      : url.includes("company_tickers_exchange")
        ? JSON.stringify({
            fields: ["cik", "name", "ticker", "exchange"],
            data: [
              [1090872, "AGILENT", "A", "NYSE"],
              [1344154, "ARAMARK", "ARMK", "NYSE"],
              [313616, "DANAHER", "DHR", "NYSE"],
            ],
          })
        : url.includes("CIK=0000313616")
          ? "<feed><company-info><cik>0000313616</cik></company-info></feed>"
          : url.includes("action=getcompany")
            ? "<feed><company-info><assigned-sic>3674</assigned-sic></company-info></feed>"
            : url.includes("profile2")
              ? '{"currency":"USD","marketCapitalization":41000.5}'
              : url.includes("newstories")
                ? "[10,11]"
                : url.includes("/item/10.")
                  ? story({ id: 10, title: "Agilent Technologies wins patent case", url: "https://news.example/agilent", kids: [20, 21, 22] })
                  : url.includes("/item/11.")
                    ? story({ id: 11, title: "Show HN: my editor", kids: [30] })
                    : url.includes("/item/22.")
                      ? story({ id: 22, type: "comment", deleted: true })
                      : url.includes("/item/2")
                        ? story({ id: Number(/item\/(\d+)/.exec(url)![1]), type: "comment", text: "They denied the contract &amp; <i>merger</i> today" })
                        : null;
  if (body === null) throw new ProviderError("http", "not in this test", undefined, 404);
  return { status: 200, body, bytes: body.length, headers: {}, notModified: false };
};
const run = (now: Date, only?: string[]) =>
  tick(sql, {
    now,
    deadline: Date.now() + 40_000,
    env: envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true", SEC_USER_AGENT: "test test@example.com", FINNHUB_API_KEY: "k" }),
    fetch: fake,
    only,
  });
beforeAll(async () => {
  ({ sql, drop, url } = await testDatabase());
}, 60_000);
afterAll(() => drop?.());
it("asks for the SEC list again soon when it arrives before the company directory", async () => {
  await run(NOW, ["sec_map"]);
  const [c] = await sql`select next_due from desk.connectors where id = 'sec_map'`;
  expect(+c!.next_due - +NOW).toBeLessThan(120_000);
  await run(later(2), ["directory"]);
  await run(later(3), ["sec_map"]);
  expect(await sql`select cik from desk.issuers where name like 'Agilent%'`).toMatchObject([{ cik: "0001090872" }]);
  const [d] = await sql`select next_due from desk.connectors where id = 'sec_map'`;
  expect(+d!.next_due - +later(3)).toBeGreaterThan(80_000_000);
});
it("fills industries for many companies per pass, and never asks twice about one without a code", async () => {
  await run(later(5), ["sec_profiles"]);
  const rows = await sql`select name, sector, industry from desk.issuers where cik is not null order by name`;
  expect(rows.map((r) => [r.sector, r.industry])).toEqual([
    ["Semiconductors", "SIC 3674"],
    ["Consumer", "SIC 5812"],
    [null, "Not assigned"],
  ]);
  const n = calls.length;
  await run(later(8), ["sec_profiles"]);
  expect(calls).toHaveLength(n);
});
it("stores the provider's market value and renews it only when it is old", async () => {
  await sql`insert into desk.watchlist (instrument_id, bucket, reason, added_at) select id, 'pinned', 't', ${NOW} from desk.instruments where symbol = 'A'`;
  await run(later(10), ["finnhub_profile"]);
  expect((await sql`select market_cap::float cap from desk.issuers where name like 'Agilent%'`)[0]!.cap).toBe(41_000_500_000);
  const n = calls.length;
  await run(later(20), ["finnhub_profile"]);
  expect(calls).toHaveLength(n);
});
it("keeps replies on a company's story for reading, without letting them make or change an event", async () => {
  const before = await sql`select stage from desk.events`;
  await run(later(30), ["hackernews"]);
  const rows =
    await sql`select title, excerpt, (select count(*)::int from desk.claims c where c.document_id = d.id) claims from desk.documents d where meta ? 'discussion' order by external_id`;
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ title: "Comment on: Agilent Technologies wins patent case", excerpt: "They denied the contract & merger today", claims: 0 });
  expect(calls.some((c) => c.includes("/item/30."))).toBe(false);
  expect(await sql`select stage from desk.events`).toHaveLength(before.length);
  const [o] = await sql`select count(distinct origin_group_id)::int n from desk.documents where title like '%Agilent%'`;
  expect(o!.n).toBe(1);
});
it("rereads stored news under new matching rules without deleting anything", async () => {
  await registerSources(sql);
  const [danaher] = await sql`select issuer_id from desk.instruments where symbol = 'DHR'`,
    doc = (externalId: string, title: string, o = {}) => ({
      externalId,
      title,
      excerpt: "",
      url: null,
      publishedAt: NOW,
      publishedDate: null,
      tz: "UTC",
      ...o,
    });
  // Wrong links and duplicates as the old rules would have stored them.
  await ingestDocuments(sql, "bluesky", [doc("junk", "Danaher should have been awarded a contract, lol", { issuerIds: [danaher!.issuer_id] })], NOW);
  await ingestDocuments(sql, "finnhub", [doc("a", "Agilent Technologies to acquire Terra Security to tackle threats")], NOW);
  await sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_detected_at, last_material_at) select issuer_id, 'merger', 'dup', 'dup', 'direct', 'reported', 'unknown', ${NOW}, ${NOW} from desk.instruments where symbol = 'A'`;
  const [dup] = await sql`select id from desk.events where subject_key = 'dup'`;
  await ingestDocuments(sql, "finnhub", [doc("b", "Agilent Technologies To Acquire Terra Security, Adding Offensive Capabilities")], NOW);
  await sql`insert into desk.claims (event_id, document_id, text, stage, polarity, facts, available_at) select ${dup!.id}, id, title, 'reported', 'unknown', '{}', ${NOW} from desk.documents where external_id = 'b'`;
  // Two headlines about one deal already join as they arrive.
  expect(await sql`select 1 from desk.events where family = 'merger' and subject_key <> 'dup'`).toHaveLength(1);
  const docs = (await sql`select count(*)::int n from desk.documents`)[0]!.n;
  await sql`delete from desk.settings where key = 'matching'`;
  const r = await recheckMatches(sql, later(40));
  expect(r).toMatchObject({ dropped: 1, withdrawn: 2 });
  expect((await sql`select stage from desk.events where family = 'contract'`).map((e) => e.stage)).toEqual(["superseded"]);
  expect((await sql`select stage from desk.events where family = 'merger' order by id`).map((e) => e.stage)).toEqual(["reported", "superseded"]);
  expect(await sql`select 1 from desk.event_transitions where cause like 'same deal as event%'`).toHaveLength(1);
  expect((await sql`select count(*)::int n from desk.documents`)[0]!.n).toBe(docs);
  expect((await sql`select value from desk.settings where key = 'matching'`)[0]!.value).toBe(MATCHING);
  expect(await recheckMatches(sql, later(41))).toEqual({ dropped: 0, linked: 0, withdrawn: 0 });
});
it("keeps one event for one regulatory step and one round of routine insider filings, as they arrive and on a reread", async () => {
  const [a] = await sql`select issuer_id from desk.instruments where symbol = 'A'`,
    issuer = a!.issuer_id as string,
    at = later(60),
    doc = (externalId: string, title: string, o = {}) => ({ externalId, title, excerpt: "", url: null, publishedAt: at, publishedDate: null, tz: "UTC", ...o }),
    form4 = (id: string, who: string, code: string) =>
      doc(id, `Form 4: ${who} reports a transaction`, {
        excerpt: `${who} code ${code} ${id}`,
        accession: id,
        formType: "4",
        issuerIds: [issuer],
        hints: { insiderCode: code },
      }),
    live = (f: string) =>
      sql`select id, stage, last_material_at from desk.events where issuer_id = ${issuer} and family = ${f} and stage <> 'superseded' order by id`;
  await ingestDocuments(
    sql,
    "finnhub",
    [
      doc("r1", "FDA Accepts Merck, Agilent Technologies Filing for Personalized Cancer Therapy"),
      doc("r2", "Safety debate goes on; FDA begins review of Merck, Agilent Technologies vaccine"),
      doc("r3", "Agilent Technologies Gets FDA Priority Review For Personalized Melanoma Vaccine"),
      doc("r4", "FDA approves Agilent Technologies personalized vaccine"),
    ],
    at,
  );
  expect(await live("regulatory")).toHaveLength(2);
  await ingestDocuments(sql, "sec", [form4("f1", "Ann Lee", "A"), form4("f2", "Bo Diaz", "S"), form4("f3", "Cy Ott", "P"), form4("f4", "Di Poe", "A")], at);
  const [grants, purchase] = await live("insider");
  expect(await live("insider")).toHaveLength(2);
  const claims = async (id: string) =>
    (await sql`select facts->>'insiderCode' code from desk.claims where event_id = ${id} order by document_id`).map((c) => c.code);
  expect(await claims(grants!.id)).toEqual(["A", "S", "A"]);
  expect(await claims(purchase!.id)).toEqual(["P"]);
  // Colleagues filing together are not independent support.
  expect(
    (await sql`select independence from desk.evidence v join desk.claims c on c.id = v.claim_id where c.event_id = ${grants!.id} order by v.id`).map(
      (v) => v.independence,
    ),
  ).toEqual(["root", expect.not.stringMatching("root"), expect.not.stringMatching("root")]);
  // As the old rules stored them: the last filing in an event of its own.
  const [split] =
    await sql`insert into desk.events (issuer_id, family, subject_key, title, relation, stage, direction, first_detected_at, last_material_at) values (${issuer}, 'insider', 'split', 'split', 'direct', 'confirmed', 'unknown', ${at}, ${at}) returning id`;
  await sql`update desk.claims set event_id = ${split!.id} where event_id = ${grants!.id} and document_id = (select id from desk.documents where external_id = 'f4')`;
  expect(await live("insider")).toHaveLength(3);
  await sql`delete from desk.settings where key = 'matching'`;
  expect((await recheckMatches(sql, later(90))).withdrawn).toBe(1);
  const after = await live("insider");
  expect(after.map((e) => e.id)).toEqual([grants!.id, purchase!.id]);
  expect(await claims(grants!.id)).toEqual(["A", "S", "A"]);
  // Joining old filings does not make the story look new.
  expect(+after[0]!.last_material_at).toBe(+at);
  expect(await live("regulatory")).toHaveLength(2);
});
it("joins events once a later story connects them", async () => {
  const at = later(200),
    doc = (externalId: string, title: string, excerpt: string) => ({ externalId, title, excerpt, url: null, publishedAt: at, publishedDate: null, tz: "UTC" }),
    open = () => sql`select id from desk.events where family = 'regulatory' and stage <> 'superseded' and first_detected_at >= ${at}`;
  await ingestDocuments(sql, "finnhub", [doc("g1", "Agilent Technologies jumps after FDA clears blood test", "It came with the purchase of Arcellx.")], at);
  await ingestDocuments(sql, "finnhub", [doc("g2", "Agilent Technologies rises after FDA clears Zenddmya", "For multiple myeloma.")], at);
  expect(await open()).toHaveLength(2);
  await ingestDocuments(sql, "finnhub", [doc("g3", "Rival falls after FDA clears Agilent Technologies and Arcellx product", "For multiple myeloma.")], at);
  expect((await recheckMatches(sql, later(201))).withdrawn).toBe(1);
  expect(await open()).toHaveLength(1);
  expect((await recheckMatches(sql, later(202))).withdrawn).toBe(0);
});
it("moves a second share class, and what was written about it, to one issuer", async () => {
  const row = (symbol: string) => ({ symbol, name: `Example ${symbol} Media Common Stock`, exchange: "Nasdaq", securityType: "common", bankrupt: false });
  await applyBatch(sql, { directory: [row("EXA"), row("EXAK")], records: 2, bytes: 0 }, NOW);
  await ingestDocuments(
    sql,
    "finnhub",
    [{ externalId: "k", title: "Example EXAK Media signs contract", excerpt: "", url: null, publishedAt: NOW, publishedDate: null, tz: "UTC" }],
    NOW,
  );
  await applyBatch(sql, { ciks: ["EXA", "EXAK"].map((symbol) => ({ cik: "0000000009", symbol, name: "Example" })), records: 2, bytes: 0 }, NOW);
  const [a] = await sql`select issuer_id from desk.instruments where symbol = 'EXA'`;
  expect(await sql`select issuer_id from desk.instruments where symbol = 'EXAK'`).toEqual([a]);
  expect(await sql`select issuer_id from desk.events where title like 'Example EXAK%'`).toEqual([a]);
  expect(
    (await sql`select norm from desk.aliases where issuer_id = ${a!.issuer_id} and kind = 'symbol' and valid_to is null order by 1`).map((r) => r.norm),
  ).toEqual(["exa", "exak"]);
});
it("adds up what a hosted database sent, and leaves out one on this computer", async () => {
  await sql`select repeat('x', 300000) big`;
  await recordTransfer(sql, NOW);
  const read = async () => Number((await sql`select value->>'2026-12-24' n from desk.settings where key = 'transfer'`)[0]?.n ?? 0);
  expect(await read()).toBe(0);
  // A second, lasting connection stands in for the hosted one.
  const other = connect(url, 1, false, true);
  await other`select repeat('x', 500000) big`;
  await recordTransfer(sql, NOW);
  await other.end();
  expect(await read()).toBeGreaterThan(499_999);
  expect(await read()).toBeLessThan(700_000);
});
it("keeps a quote stamped after the pass began, and uses it in the same pass", async () => {
  const open = etInstant("2026-12-28", 10, 0),
    quote = (ms: number) => ({ t: new Date(+open + ms).toISOString(), bp: 140, ap: 140.1 }),
    slow: Fetcher = async () => {
      await new Promise((r) => setTimeout(r, 300));
      // One a moment after the pass began, one a little ahead of this computer's clock, one nonsensical.
      const body = JSON.stringify({ quotes: { A: quote(150), ARMK: quote(1_500), DHR: quote(600_000) } });
      return { status: 200, body, bytes: body.length, headers: {}, notModified: false };
    };
  await tick(sql, {
    now: open,
    deadline: Date.now() + 40_000,
    env: envSchema.parse({ APP_MODE: "research", ENABLE_COLLECTION: "true", ALPACA_API_KEY_ID: "k", ALPACA_API_SECRET_KEY: "s" }),
    fetch: slow,
    only: ["alpaca_quotes"],
    symbols: ["A", "ARMK", "DHR"],
  });
  const rows = await sql`select i.symbol, q.at, q.received_at from desk.quotes q join desk.instruments i on i.id = q.instrument_id order by 1`;
  expect(rows.map((r) => r.symbol)).toEqual(["A", "ARMK"]);
  for (const r of rows) {
    expect(+r.at).toBeLessThanOrEqual(+r.received_at);
    expect(+r.received_at - +open).toBeGreaterThanOrEqual(300);
  }
});
