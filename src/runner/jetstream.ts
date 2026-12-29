import { z } from "zod";
import { socialMatches, type AliasRow } from "@/domain/identity";
import { ingestDocuments, loadAliases, type DocumentInput } from "@/engine/ingest";
import { plain, safeLink } from "@/providers/parse";
import type { Db } from "@/server/db";
const HOST = "wss://jetstream.us-east.bsky.network/xrpc/network.bsky.jetstream.subscribeEvents";
const event = z.object({
  payload: z.object({
    did: z.string().startsWith("did:"),
    seq: z.number(),
    time: z.string(),
    operation: z.enum(["create", "update", "delete"]),
    collection: z.literal("app.bsky.feed.post"),
    rkey: z.string().regex(/^[\w.~:-]{1,64}$/),
    record: z
      .object({
        text: z.string().max(5000).default(""),
        createdAt: z.string().optional(),
        langs: z.array(z.string()).optional().catch(undefined),
        embed: z
          .object({ external: z.object({ uri: z.string() }).optional() })
          .loose()
          .optional(),
      })
      .loose()
      .optional(),
  }),
});
export type Post = z.infer<typeof event>["payload"];
export function parsePost(frame: string): Post | null {
  try {
    return event.parse(JSON.parse(frame)).payload;
  } catch {
    return null;
  }
}
const BASE32 = "234567abcdefghijklmnopqrstuvwxyz";
/** When a post was written. Its key holds the time. An imported or edited post reaches the stream long after that. */
export function writtenAt(p: Post): Date | null {
  if (/^[2-7a-j][2-7a-z]{12}$/.test(p.rkey)) {
    let n = 0n;
    for (const c of p.rkey) n = n * 32n + BigInt(BASE32.indexOf(c));
    return new Date(Number((n >> 10n) / 1000n));
  }
  const at = Date.parse(p.record?.createdAt ?? "");
  return Number.isNaN(at) ? null : new Date(at);
}
/** Runs before anything is stored. Only clear company matches pass. Accounts the owner chose may name a company without market language. */
export function relevant(p: Post, aliases: AliasRow[], chosen: ReadonlySet<string> = new Set()): DocumentInput | null {
  const externalId = `${p.did}/${p.rkey}`,
    base = { externalId, excerpt: "", url: null, publishedAt: null, publishedDate: null, tz: null };
  if (p.operation === "delete") return { ...base, title: "", deleted: true };
  const at = writtenAt(p),
    langs = p.record?.langs;
  if (at && Date.parse(p.time) - +at > 24 * 3600_000) return null;
  if (langs?.length && !langs.some((l) => /^en\b/i.test(l)) && !chosen.has(p.did)) return null;
  const text = plain(p.record?.text, 300),
    linked = socialMatches(text, aliases, chosen.has(p.did));
  if (!linked.length || linked.length > 3) return null;
  return {
    ...base,
    title: text,
    url: `https://bsky.app/profile/${p.did}/post/${p.rkey}`,
    rootUrl: safeLink(p.record?.embed?.external?.uri),
    author: p.did,
    publishedAt: new Date(p.time),
    tz: "UTC",
    issuerIds: linked.map((m) => m.issuerId),
  };
}
/** Accounts the owner added in Settings. */
export async function accounts(sql: Db): Promise<Set<string>> {
  const [r] = await sql<{ value: { did: string }[] }[]>`select value from desk.settings where key = 'bluesky_accounts'`;
  return new Set(r?.value.map((a) => a.did));
}
/** Long-running; worker only. Reconnects from the saved cursor and records any gap. */
export async function runJetstream(sql: Db, signal: AbortSignal, log: (m: string) => void) {
  const STALE = 60_000;
  let attempt = 0,
    unread = 0;
  const saved = async () => {
    const [c] = await sql<{ cursor: { seq?: number; at?: string }; paused: boolean }[]>`select cursor, paused from desk.connectors where id = 'jetstream'`;
    return !c || c.paused ? null : { c, aliases: await loadAliases(sql), chosen: await accounts(sql) };
  };
  while (!signal.aborted) {
    let start: Awaited<ReturnType<typeof saved>>;
    try {
      start = await saved();
      unread = 0;
    } catch (e) {
      // Nothing is lost: the stream continues from the saved position once the database can be read.
      if (!unread++) log(`jetstream waits for the database: ${(e as Error).message || (e as { code?: string }).code}`);
      await wait(Math.min(60_000, 1_000 * 2 ** Math.min(unread, 6)), signal);
      continue;
    }
    if (!start) {
      await wait(30_000, signal);
      continue;
    }
    const { c } = start;
    let aliases = start.aliases,
      buffer: DocumentInput[] = [],
      seq = c.cursor.seq ?? 0,
      seen = Date.now(),
      first = true,
      loaded = Date.now(),
      chosen = start.chosen;
    const ws = new WebSocket(`${HOST}?collections=app.bsky.feed.post&kinds=commit${seq ? `&cursor=${seq}` : ""}`, ["xrpc.v1.json"]);
    const closed = new Promise<void>((r) => {
      ws.onclose = () => r();
      ws.onerror = () => r();
    });
    ws.onmessage = (m) => {
      if (typeof m.data !== "string" || m.data.length > 200_000) return;
      const p = parsePost(m.data);
      if (!p) return;
      seen = Date.now();
      if (first) {
        first = false;
        attempt = 0;
        if (c.cursor.at && p.seq > seq + 1 && Date.parse(p.time) - Date.parse(c.cursor.at) > 60_000)
          void sql`insert into desk.coverage_gaps (stream, from_at, to_at, reason) values ('jetstream', ${c.cursor.at!}, ${p.time}, 'outside the replay window')`.catch(
            () => {},
          );
      }
      seq = Math.max(seq, p.seq);
      const d = relevant(p, aliases, chosen);
      if (d && buffer.length < 500) buffer.push(d);
    };
    let flushes = 0,
      noted = 0;
    const flush = async () => {
      const batch = buffer;
      buffer = [];
      // Posts that could not be stored wait for the next attempt. Storing one twice changes nothing.
      await store(batch).catch((e) => {
        buffer = [...batch, ...buffer].slice(0, 500);
        throw e;
      });
    };
    const store = async (batch: typeof buffer) => {
      // With nothing to store, the position is saved every half minute instead of every few seconds.
      if (!batch.length && Date.now() - noted < 30_000) return;
      const at = seq;
      const deletes = batch.filter((d) => d.deleted),
        keep = deletes.length
          ? new Set(
              (
                await sql<
                  { external_id: string }[]
                >`select external_id from desk.documents where source_id = 'bluesky' and external_id = any(${deletes.map((d) => d.externalId)})`
              ).map((r) => r.external_id),
            )
          : new Set<string>();
      const kept = batch.filter((d) => !d.deleted || keep.has(d.externalId));
      if (kept.length) await ingestDocuments(sql, "bluesky", kept, new Date(), aliases);
      noted = Date.now();
      if (at)
        await sql`update desk.connectors set last_attempt = now(), last_success = now(), last_observation = now(), failures = 0, error_kind = null, error = null, cursor = ${sql.json({ seq: at, at: new Date().toISOString() })} where id = 'jetstream'`;
      if (flushes++ % 3 === 0) chosen = await accounts(sql);
      if (Date.now() - loaded > 3600_000) {
        aliases = await loadAliases(sql);
        loaded = Date.now();
      }
    };
    let open = true;
    void closed.then(() => (open = false));
    while (open && !signal.aborted) {
      await Promise.race([closed, wait(5_000, signal)]);
      if (Date.now() - seen > STALE) break;
      await flush().catch((e: Error) => log(`jetstream store: ${e.message || (e as { code?: string }).code || e.name}`));
    }
    ws.close();
    await flush().catch(() => {});
    if (signal.aborted) return;
    attempt++;
    await sql`update desk.connectors set failures = failures + 1, error_kind = 'network', error = 'stream disconnected' where id = 'jetstream'`.catch(() => {});
    await wait(Math.min(300_000, 1_000 * 2 ** Math.min(attempt, 8)) * (0.8 + Math.random() * 0.4), signal);
  }
}
export const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((r) => {
    if (signal?.aborted) return r();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      r();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
