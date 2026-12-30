import { lookup as dnsLookup } from "node:dns";
import type { LookupFunction } from "node:net";
import { pipeline, type Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import ipaddr from "ipaddr.js";
import { Agent, request, type Dispatcher } from "undici";
import { env } from "@/server/env";

export type FailureKind = "blocked" | "timeout" | "network" | "rate_limited" | "denied" | "http" | "too_large" | "malformed";
export class ProviderError extends Error {
  constructor(
    public kind: FailureKind,
    message: string,
    public retryAfterS?: number,
    public status?: number,
  ) {
    super(message);
  }
}
/** Host to allowed path prefixes. Nothing else can be requested. */
export const ALLOWED: Record<string, string[]> = {
  "www.sec.gov": ["/files/", "/cgi-bin/browse-edgar", "/Archives/edgar/", "/news/"],
  "data.sec.gov": ["/submissions/", "/api/xbrl/companyfacts/"],
  "www.nasdaqtrader.com": ["/rss.aspx", "/dynamic/symdir/"],
  "apewisdom.io": ["/api/v1.0/filter/"],
  "hacker-news.firebaseio.com": ["/v0/"],
  "clinicaltrials.gov": ["/api/v2/"],
  "public.api.bsky.app": ["/xrpc/com.atproto.identity.resolveHandle"],
  "api.sam.gov": ["/opportunities/v2/search"],
  "api.adanos.com": ["/reddit/stocks/v1/", "/x/stocks/v1/"],
  "app.sentisense.ai": [
    "/api/v1/stocks/",
    "/api/v1/trackers/",
    "/api/v1/documents/",
    "/api/v2/market-mood",
    "/api/v1/insider/",
    "/api/v1/politicians/",
    "/api/v1/market-summary",
    "/api/v1/options/overview",
    "/api/v1/indexes/fed-sentiment",
    "/api/v1/institutional/flows",
    "/api/v1/screener/",
    "/api/v1/calendar/earnings",
  ],
  "markets.newyorkfed.org": ["/api/rates/unsecured/effr/", "/api/rp/reverserepo/propositions/", "/api/soma/summary.json"],
  "api.fiscaldata.treasury.gov": ["/services/api/fiscal_service/v1/accounting/dts/operating_cash_balance"],
  "home.treasury.gov": ["/resource-center/data-chart-center/interest-rates/pages/xml"],
  "api.bls.gov": ["/publicAPI/v1/timeseries/data/"],
  "finnhub.io": ["/api/v1/"],
  "data.alpaca.markets": ["/v2/stocks/", "/v1/corporate-actions"],
  "paper-api.alpaca.markets": ["/v2/assets", "/v2/calendar", "/v2/clock"],
  "www.federalreserve.gov": ["/feeds/"],
  "www.fda.gov": ["/about-fda/contact-fda/stay-informed/rss-feeds/"],
  "nvidianews.nvidia.com": ["/releases.xml"],
  "www.war.gov": ["/DesktopModules/ArticleCS/RSS.ashx"],
  "www.nasa.gov": ["/news-release/feed/"],
  "www.cisa.gov": ["/cybersecurity-advisories/"],
  "blogs.microsoft.com": ["/feed/"],
  "www.apple.com": ["/newsroom/rss-feed.rss"],
  "news.lockheedmartin.com": ["/news-releases"],
  "www.justice.gov": ["/news/rss"],
};
/** The only addresses that may be sent a question in the body. They search a list and change nothing. */
const ASKED: [string, string][] = [["app.sentisense.ai", "/api/v1/screener/"]];
/** `approved` holds exact feed addresses the owner added. They get the same HTTPS and private-address checks. */
export function checkUrl(raw: string, approved: string[] = []): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ProviderError("blocked", "not a valid URL");
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) throw new ProviderError("blocked", "only plain HTTPS is allowed");
  if (approved.includes(u.href)) return u;
  if (!Object.hasOwn(ALLOWED, u.hostname) || !ALLOWED[u.hostname]!.some((p) => u.pathname.startsWith(p)))
    throw new ProviderError("blocked", `${u.hostname} is not an approved address`);
  return u;
}
export function isPublicAddress(ip: string): boolean {
  try {
    return ipaddr.process(ip).range() === "unicast";
  } catch {
    return false;
  }
}
/** The connection uses the address checked here, so a second DNS answer cannot redirect it. */
export const guardedLookup: LookupFunction = (host, options, cb) => {
  dnsLookup(host, { ...options, all: true }, (err, found) => {
    if (err) return cb(err, "", 0);
    if (!found.length || found.some((a) => !isPublicAddress(a.address))) return cb(new Error("private address refused"), "", 0);
    if (options.all) return cb(null, found);
    cb(null, found[0]!.address, found[0]!.family);
  });
};
const agent = new Agent({ connect: { lookup: guardedLookup, timeout: 10_000 }, connections: 4 });

export interface FetchOptions {
  headers?: Record<string, string>;
  /** Sent as the body of a search. Every other request only reads. */
  json?: unknown;
  /** Applies to the text, also when it travels compressed. */
  maxBytes?: number;
  /** Asks for a compressed answer. */
  gzip?: boolean;
  timeoutMs?: number;
  approved?: string[];
  dispatcher?: Dispatcher;
}
export interface Fetched {
  status: number;
  body: string;
  /** As sent over the network. */
  bytes: number;
  headers: Record<string, string>;
  notModified: boolean;
}
export type Fetcher = (url: string, options?: FetchOptions) => Promise<Fetched>;

export const safeFetch: Fetcher = async (raw, o = {}) => {
  if (env().APP_MODE === "demo") throw new ProviderError("blocked", "demo mode makes no outbound requests");
  const signal = AbortSignal.timeout(o.timeoutMs ?? 20_000),
    max = o.maxBytes ?? 5_000_000,
    first = checkUrl(raw, o.approved);
  if (o.json !== undefined && !ASKED.some(([h, p]) => first.hostname === h && first.pathname.startsWith(p)))
    throw new ProviderError("blocked", "this address may only be read");
  let url = first;
  try {
    for (let hop = 0; hop < 4; hop++) {
      const res = await request(url, {
        dispatcher: o.dispatcher ?? agent,
        signal,
        ...(o.json === undefined ? {} : { method: "POST" as const, body: JSON.stringify(o.json) }),
        headers: {
          "user-agent": "catalyst-desk/0.1 (private research tool)",
          ...(o.gzip ? { "accept-encoding": "gzip" } : {}),
          ...(o.json === undefined ? {} : { "content-type": "application/json" }),
          ...(url.host === first.host ? o.headers : {}),
        },
      });
      const headers = Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, String(v)]));
      const s = res.statusCode;
      if (s >= 300 && s < 400 && s !== 304) {
        await res.body.dump();
        if (o.json !== undefined) throw new ProviderError("http", "a search was sent elsewhere");
        if (!headers.location) throw new ProviderError("malformed", "redirect without a destination");
        url = checkUrl(new URL(headers.location, url).href, o.approved);
        continue;
      }
      if (s === 304) {
        await res.body.dump();
        return { status: s, body: "", bytes: 0, headers, notModified: true };
      }
      const chunks: Buffer[] = [];
      let bytes = 0,
        size = 0,
        text: Readable = res.body;
      if (o.gzip && headers["content-encoding"] === "gzip") {
        res.body.on("data", (c: Buffer) => (bytes += c.length));
        // An error on either side ends the reading below.
        text = pipeline(res.body, createGunzip(), () => {});
      }
      for await (const c of text) {
        size += c.length;
        if (size > max) {
          res.body.destroy();
          throw new ProviderError("too_large", `response exceeded ${max} bytes`);
        }
        chunks.push(c);
      }
      if (s === 429) throw new ProviderError("rate_limited", "rate limited", retryAfter(headers["retry-after"]), s);
      if (s === 401 || s === 403) throw new ProviderError("denied", `access denied (${s})`, undefined, s);
      if (s !== 200) throw new ProviderError("http", `unexpected status ${s}`, retryAfter(headers["retry-after"]), s);
      return {
        status: s,
        body: Buffer.concat(chunks)
          .toString("utf8")
          .replace(/^\uFEFF/, ""),
        bytes: bytes || size,
        headers,
        notModified: false,
      };
    }
    throw new ProviderError("blocked", "too many redirects");
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    // Never include the URL: query strings can hold keys.
    if (signal.aborted) throw new ProviderError("timeout", "request timed out");
    throw new ProviderError(/private address/.test(String(e)) ? "blocked" : "network", "connection failed");
  }
};
export function retryAfter(v: string | undefined, now = Date.now()): number | undefined {
  if (!v) return undefined;
  if (/^\d+$/.test(v)) return +v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : Math.max(0, Math.ceil((t - now) / 1000));
}
