import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { MockAgent } from "undici";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { resetEnvForTests } from "@/server/env";
import { checkUrl, isPublicAddress, retryAfter, safeFetch } from "@/providers/http";
import { parseFeed, parseJson, plain, published } from "@/providers/parse";

const FEED = "https://www.federalreserve.gov/feeds/press_all.xml";
let mock: MockAgent;
const reply = (status: number, body = "", headers: Record<string, string> = {}) =>
  mock.get("https://www.federalreserve.gov").intercept({ path: "/feeds/press_all.xml" }).reply(status, body, { headers });
beforeEach(() => {
  process.env.CATALYST_SKIP_ENV_FILES = "1";
  process.env.APP_MODE = "research";
  resetEnvForTests();
  mock = new MockAgent();
  mock.disableNetConnect();
});
const get = (o = {}) => safeFetch(FEED, { dispatcher: mock, ...o });

describe("outbound guard", () => {
  it("makes no requests in demo mode", async () => {
    process.env.APP_MODE = "demo";
    resetEnvForTests();
    await expect(get()).rejects.toMatchObject({ kind: "blocked" });
  });
  it.each([
    "http://www.sec.gov/files/a",
    "https://evil.example/x",
    "https://www.sec.gov/other",
    ["https://someone:x", "www.sec.gov/files/a"].join("@"),
    "https://www.sec.gov:8443/files/a",
    "https://api.alpaca.markets/v2/orders",
    "https://paper-api.alpaca.markets/v2/orders",
    "https://www.sec.gov/files/../admin",
    "https://constructor/x",
  ])("refuses %s", (u) => expect(() => checkUrl(u)).toThrow());
  it.each(["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "::ffff:192.168.1.1", "100.75.1.1", "fd00::1", "0.0.0.0"])("refuses address %s", (ip) =>
    expect(isPublicAddress(ip)).toBe(false),
  );
  it("sends a question only to the search addresses, and never follows it elsewhere", async () => {
    await expect(get({ json: { a: 1 } })).rejects.toMatchObject({ kind: "blocked", message: "this address may only be read" });
    await expect(safeFetch("https://paper-api.alpaca.markets/v2/assets", { dispatcher: mock, json: {} })).rejects.toMatchObject({ kind: "blocked" });
    const search = "https://app.sentisense.ai/api/v1/screener/execute",
      pool = mock.get("https://app.sentisense.ai");
    pool.intercept({ path: "/api/v1/screener/execute", method: "POST", body: '{"limit":1}' }).reply(200, "{}");
    expect((await safeFetch(search, { dispatcher: mock, json: { limit: 1 } })).body).toBe("{}");
    pool.intercept({ path: "/api/v1/screener/execute", method: "POST" }).reply(302, "", { headers: { location: "https://www.sec.gov/files/a" } });
    await expect(safeFetch(search, { dispatcher: mock, json: { limit: 1 } })).rejects.toMatchObject({ kind: "http" });
  });
  it("refuses a redirect off the approved list", async () => {
    reply(302, "", { location: "https://evil.example/" });
    await expect(get()).rejects.toMatchObject({ kind: "blocked" });
  });
  it("classifies failures", async () => {
    reply(429, "", { "retry-after": "30" });
    await expect(get()).rejects.toMatchObject({ kind: "rate_limited", retryAfterS: 30 });
    reply(403);
    await expect(get()).rejects.toMatchObject({ kind: "denied" });
    reply(200, "x".repeat(50));
    await expect(get({ maxBytes: 10 })).rejects.toMatchObject({ kind: "too_large" });
    reply(304);
    expect((await get()).notModified).toBe(true);
  });
  it("reads both Retry-After forms", () => expect(retryAfter("Thu, 01 Jan 2026 00:01:00 GMT", Date.UTC(2026, 0, 1))).toBe(60));
});
describe("untrusted content", () => {
  it("reads captured RSS and Atom feeds", () => {
    for (const f of ["fed.xml", "apple.atom.xml"]) {
      const items = parseFeed(readFileSync(`tests/fixtures/${f}`, "utf8"));
      expect(items).toHaveLength(20);
      expect(items.every((i) => i.url?.startsWith("https://") && i.publishedAt)).toBe(true);
    }
  });
  it("tells an empty feed from a changed one", () => {
    expect(parseFeed("<rss><channel><title>t</title></channel></rss>")).toEqual([]);
    expect(() => parseFeed("<html><body>Checking your browser</body></html>")).toThrow(/neither/);
    expect(() => parseFeed('<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><rss/>')).toThrow(/refused/);
    expect(() => parseJson('{"error":"x"}', z.object({ results: z.array(z.string()) }))).toThrow(/results/);
  });
  it("strips scripts, including encoded ones, and unsafe links", () => {
    expect(plain("a &lt;script&gt;alert(1)&lt;/script&gt; <b>b</b> &amp; c")).toBe("a b & c");
    expect(parseFeed("<rss><channel><item><guid>1</guid><title>T</title><link>javascript:alert(1)</link></item></channel></rss>")[0]?.url).toBeNull();
  });
  it("never invents a time", () => {
    expect(published("2026-05-01")).toMatchObject({ publishedAt: null, publishedDate: "2026-05-01" });
    expect(published("May 1 2026 10:00")).toMatchObject({ publishedAt: null, publishedDate: null });
  });
});

describe("compressed answers", () => {
  const u = new URL(FEED),
    text = "abc ".repeat(5_000),
    packed = gzipSync(text),
    reply = (body: Buffer, headers = { "content-encoding": "gzip" }) =>
      mock
        .get(u.origin)
        .intercept({ path: u.pathname + u.search, headers: { "accept-encoding": "gzip" } })
        .reply(200, body, { headers });
  it("unpacks the text and counts what travelled", async () => {
    reply(packed);
    expect(await get({ gzip: true })).toMatchObject({ body: text, bytes: packed.length });
  });
  it("limits the unpacked size, and refuses an answer that breaks off", async () => {
    reply(packed);
    await expect(get({ gzip: true, maxBytes: 10_000 })).rejects.toMatchObject({ kind: "too_large" });
    reply(packed.subarray(0, packed.length - 12));
    await expect(get({ gzip: true })).rejects.toMatchObject({ kind: "network" });
  });
});
