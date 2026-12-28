import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { DEFAULTS } from "@/domain/config";
import { ingestDocuments } from "@/engine/ingest";
import { evaluateEvent } from "@/engine/evaluate";
import { snapshot } from "@/engine/market";
import { analyzeNext, brief, runAnalyst, stored } from "@/runner/analyst";
import { tick } from "@/runner/tick";
import { marketWatch } from "@/server/local-model";
import { envSchema } from "@/server/env";
import { scene, T } from "./scene";
let s: Awaited<ReturnType<typeof scene>>,
  rumor: string,
  reply: (docs: { id: string; standing: string; passages: { id: string; text: string }[] }[]) => unknown,
  hang = false,
  last: Record<string, unknown> & { messages: unknown[]; options: object } = { messages: [], options: {} },
  calls = 0;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/tags") return void res.end(JSON.stringify({ models: [{ name: "tiny:latest" }] }));
    calls++;
    last = JSON.parse(body);
    if (hang) return;
    if (!last.messages.length) return void res.end(JSON.stringify({ message: { content: "" } }));
    const docs = JSON.parse(JSON.parse(body).messages[1].content).documents;
    res.end(JSON.stringify({ message: { content: JSON.stringify(reply(docs)) } }));
  });
});
const env = () =>
  envSchema.parse({ APP_MODE: "research", OLLAMA_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, OLLAMA_MODEL: "tiny" });
const POST = "Northwind Systems CONFIRMED to be acquired, reportedly signed today";
const facts = () =>
  s.sql`select (select jsonb_agg(d order by id) from desk.decisions d) decisions, (select jsonb_agg(e order by id) from desk.events e) events, (select jsonb_agg(c order by id) from desk.claims c) claims, (select jsonb_agg(v order by id) from desk.evidence v) evidence, (select count(*) from desk.orders) orders, (select count(*) from desk.positions) positions`;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  s = await scene();
  await s.sql`insert into desk.sources (id, connector, name, tier) values ('posts', 'x', 'Posts', 'social')`;
  // Forty accounts repeating one claim, each calling it confirmed.
  const r = await ingestDocuments(
    s.sql,
    "posts",
    Array.from({ length: 40 }, (_, i) => ({
      externalId: `p${i}`,
      title: `$NWS ${POST}`,
      excerpt: `Account ${i}`,
      url: `https://example.com/${i}`,
      publishedAt: T,
      publishedDate: null,
      tz: null,
    })),
    T,
  );
  rumor = String(r.events[0]);
  await evaluateEvent(s.sql, rumor, await snapshot(s.sql, T, DEFAULTS), s.cfg);
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await s.drop();
});
it("anonymous posts never confirm anything, however many repeat it", async () => {
  const [e] = await s.sql`select stage from desk.events where id = ${rumor}`;
  expect(e!.stage).toBe("unverified");
  const b = (await brief(s.sql, rumor, T))!;
  expect(b.state).not.toBe("paper_candidate");
  expect(b.docs.filter((d) => d.standing !== "rules").every((d) => d.standing === "unverified")).toBe(true);
});
it("a model that confirms the rumor changes nothing and is refused", async () => {
  const before = await facts();
  reply = (docs) => ({
    summary: docs
      .filter((d) => d.standing !== "rules")
      .slice(0, 1)
      .map((d) => ({ text: "The acquisition of Northwind Systems is confirmed.", quote: d.passages[0]!.id })),
    bull: [],
    bear: [],
    explanation: [],
  });
  for (let i = 0; i < 6 && (await analyzeNext(s.sql, env(), () => T)); i++);
  const got = await stored(s.sql, (await brief(s.sql, rumor, T))!, "tiny");
  expect(got).toMatchObject({ status: "rejected", body: null });
  expect(got!.reason).toMatch(/whether the claim is true/);
  expect(await facts()).toEqual(before);
  // The same evidence is not sent again.
  const n = calls;
  expect(await analyzeNext(s.sql, env(), () => T)).toBeNull();
  expect(calls).toBe(n);
});
it("keeps attributed wording, and drops it when the evidence or the post goes away", async () => {
  await s.sql`delete from desk.analyses`;
  const before = await facts();
  reply = (docs) => ({
    summary: docs
      .filter((d) => d.standing === "unverified")
      .slice(0, 1)
      .map((d) => ({
        text: "An unverified post claims Northwind Systems is to be acquired.",
        quote: d.passages[0]!.id,
      })),
    bull: [],
    bear: [],
    explanation: [],
  });
  for (let i = 0; i < 6 && (await analyzeNext(s.sql, env(), () => T)); i++);
  const b = (await brief(s.sql, rumor, T))!;
  expect(await stored(s.sql, b, "tiny")).toMatchObject({ status: "ok", body: { summary: [{ evidence: b.docs[0]!.id }] } });
  expect(await facts()).toEqual(before);
  expect(last).toMatchObject({ think: false, options: { temperature: 0, num_ctx: 4096, num_thread: 6 } });
  expect(await stored(s.sql, { ...b, hash: "other" }, "tiny")).toBeNull();
  // A new decision keeps the note but hides its explanation. Another repost changes nothing. Neither asks the model again.
  const n = calls;
  expect((await stored(s.sql, b, "tiny"))!.explains).toBe(true);
  expect((await stored(s.sql, { ...b, rulesHash: "other" }, "tiny"))!.explains).toBe(false);
  await ingestDocuments(
    s.sql,
    "posts",
    [
      {
        externalId: "late",
        title: `$NWS ${POST}!!`,
        excerpt: "One more account",
        url: "https://example.com/late",
        publishedAt: T,
        publishedDate: null,
        tz: null,
      },
    ],
    T,
  );
  expect((await brief(s.sql, rumor, T))!.hash).toBe(b.hash);
  expect(await analyzeNext(s.sql, env(), () => T)).toBeNull();
  expect(calls).toBe(n);
  await ingestDocuments(
    s.sql,
    "posts",
    [{ externalId: "p0", title: "", excerpt: "", url: null, publishedAt: null, publishedDate: null, tz: null, deleted: true }],
    T,
  );
  expect(await s.sql`select 1 from desk.analyses where event_id = ${rumor}`).toHaveLength(0);
});
it("does not read the same evidence again until it changes or ten minutes pass", async () => {
  while (await analyzeNext(s.sql, env(), () => T));
  const idle = { mark: "", until: 0 },
    look = (seconds: number) => analyzeNext(s.sql, env(), () => new Date(+T + seconds * 1000), undefined, idle);
  expect(await look(0)).toBeNull();
  const { mark, until } = idle;
  expect(until).toBe(+T + 600_000);
  expect(await look(60)).toBeNull();
  expect(idle).toEqual({ mark, until });
  // A new decision about one of the events is looked at right away, and so is everything once the time is up.
  await s.sql`insert into desk.decisions (event_id, instrument_id, decided_at, state, catalyst_score, catalyst_coverage, opportunity_score, opportunity_coverage, components, features, inputs, blockers, plan, config_id, formula_version, input_hash)
    select event_id, instrument_id, ${T}, state, catalyst_score, catalyst_coverage, opportunity_score, opportunity_coverage, components, features, inputs, blockers, plan, config_id, formula_version, 'again' from desk.decisions where event_id = ${rumor} order by id desc limit 1`;
  await look(90);
  expect(idle.mark).not.toBe(mark);
  const again = idle.until;
  while (await look(90));
  await look(800);
  expect(idle.until).toBeGreaterThan(again);
});
it("a corrected record replaces the old text and asks for a new note, and an original outranks posts", async () => {
  await evaluateEvent(s.sql, s.event, await snapshot(s.sql, T, DEFAULTS), s.cfg);
  const before = (await brief(s.sql, s.event, T))!,
    old = before.docs[0]!;
  expect(old.standing).toBe("confirmed");
  await ingestDocuments(
    s.sql,
    "ir",
    [
      {
        externalId: "1",
        title: "Northwind Systems awarded contract by Navy",
        excerpt: "Correction: the committed contract is worth $30 million over three years",
        url: "https://ir.example/1",
        publishedAt: T,
        publishedDate: null,
        tz: "ET",
      },
    ],
    T,
  );
  const after = (await brief(s.sql, s.event, T))!;
  expect(after.docs[0]!.excerpt).toContain("$30 million");
  expect(after.docs.some((d) => d.id === old.id)).toBe(false);
  expect(after.docs.some((d) => d.standing === "unverified")).toBe(false);
  expect(after.hash).not.toBe(before.hash);
});
it("watches from an hour before the open to just after the close on trading days", () => {
  expect(
    ["2026-09-16T12:00Z", "2026-09-16T12:31Z", "2026-09-16T20:14Z", "2026-09-16T20:16Z", "2026-09-19T15:00Z"].map((x) => marketWatch(new Date(x))),
  ).toEqual([false, true, true, false, false]);
});
it("keeps the model loaded during market hours, only while collecting", async () => {
  while (await analyzeNext(s.sql, env(), () => T));
  const run = async (collect: boolean) => {
    const stop = new AbortController(),
      n = calls,
      loop = runAnalyst(
        s.sql,
        { ...env(), ENABLE_COLLECTION: collect },
        stop.signal,
        () => {},
        () => T,
      );
    await new Promise((r) => setTimeout(r, 400));
    stop.abort();
    await loop;
    return calls - n;
  };
  expect(await run(false)).toBe(0);
  expect(await run(true)).toBe(1);
  // It loads the model without asking anything.
  expect(last.messages).toEqual([]);
});
it("collection keeps running while the model hangs, and stopping does not wait for it", async () => {
  await s.sql`delete from desk.analyses`;
  hang = true;
  const stop = new AbortController(),
    n = calls,
    loop = runAnalyst(
      s.sql,
      env(),
      stop.signal,
      () => {},
      () => T,
    );
  await expect.poll(() => calls, { timeout: 5_000 }).toBeGreaterThan(n);
  const t = Date.now(),
    r = await tick(s.sql, { now: new Date(+T + 60_000), deadline: Date.now() + 20_000, env: env() });
  expect(r.skipped).toBeUndefined();
  expect(r.evaluated).toBeGreaterThan(0);
  expect(Date.now() - t).toBeLessThan(10_000);
  const end = Date.now();
  stop.abort();
  await loop;
  expect(Date.now() - end).toBeLessThan(1_000);
  hang = false;
});
