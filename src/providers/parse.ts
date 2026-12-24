import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { ProviderError } from "./http";

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", processEntities: false, parseTagValue: false, trimValues: true });
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? all;
    const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : " ";
  });
/** Reduces markup to plain text. The result is still untrusted and is only ever rendered as text. */
export function plain(value: unknown, max = 1200): string {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>)["#text"] : value;
  const strip = (s: string) => s.replace(/<(script|style)\b[\s\S]*?(<\/\1\s*>|$)/gi, " ").replace(/<[^>]*>/g, " ");
  return strip(decode(strip(String(raw ?? ""))))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
export function parseXml(body: string): Record<string, unknown> {
  // Quoted article text may mention a doctype. Only real markup counts.
  if (/<!DOCTYPE|<!ENTITY/i.test(body.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ""))) throw new ProviderError("malformed", "document type declarations are refused");
  if (!/^\s*</.test(body)) throw new ProviderError("malformed", "not XML");
  try {
    return xml.parse(body) as Record<string, unknown>;
  } catch {
    throw new ProviderError("malformed", "XML could not be read");
  }
}
export function parseJson<T>(body: string, schema: z.ZodType<T>): T {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new ProviderError("malformed", "not JSON");
  }
  const r = schema.safeParse(data);
  if (!r.success) throw new ProviderError("malformed", `schema changed at ${r.error.issues[0]?.path.join(".") || "root"}`);
  return r.data;
}
const list = (v: unknown): Record<string, unknown>[] => (v === undefined || v === "" ? [] : Array.isArray(v) ? v : [v]) as Record<string, unknown>[];
export function safeLink(v: unknown): string | null {
  try {
    const u = new URL(plain(v, 2000));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}
export interface FeedItem {
  id: string;
  title: string;
  url: string | null;
  excerpt: string;
  publishedAt: Date | null;
  publishedDate: string | null;
  tz: string | null;
}
/** A date with no time stays a date. It never gains an invented hour. */
export function published(raw: string): Pick<FeedItem, "publishedAt" | "publishedDate" | "tz"> {
  const day = /^(\d{4}-\d{2}-\d{2})$/.exec(raw)?.[1];
  if (day) return { publishedAt: null, publishedDate: day, tz: null };
  const zone = /(Z|GMT|UTC|[ECMP][SD]T|[+-]\d{2}:?\d{2})$/.exec(raw)?.[1],
    t = Date.parse(raw);
  return zone && /\d{1,2}:\d{2}/.test(raw) && !Number.isNaN(t)
    ? { publishedAt: new Date(t), publishedDate: null, tz: zone }
    : { publishedAt: null, publishedDate: null, tz: null };
}
export function parseFeed(body: string): FeedItem[] {
  const doc = parseXml(body) as { rss?: { channel?: Record<string, unknown> }; feed?: Record<string, unknown> };
  const rss = doc.rss?.channel,
    atom = doc.feed;
  if (!rss && !atom) throw new ProviderError("malformed", "neither RSS nor Atom");
  return list(rss ? rss.item : atom!.entry).flatMap((i) => {
    const links = Array.isArray(i.link) ? (i.link as unknown[]) : [i.link];
    const alternate = links.find((l) => !!l && typeof l === "object" && ["alternate", undefined].includes((l as Record<string, string>)["@rel"])) as
      Record<string, string> | undefined;
    const url = safeLink(rss ? i.link : alternate?.["@href"]),
      title = plain(i.title, 400),
      id = plain(i.guid ?? i.id, 500) || url;
    if (!title || !id) return [];
    return [
      {
        id,
        title,
        url,
        excerpt: plain(i.description ?? i.summary ?? i.content, 1200),
        ...published(plain(i.pubDate ?? i.published ?? i.updated ?? i["dc:date"], 80)),
      },
    ];
  });
}
