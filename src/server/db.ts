import { subscribe } from "node:diagnostics_channel";
import type { Socket } from "node:net";
import postgres from "postgres";
import { authorityFor } from "./ca";
import { env } from "./env";

export type Db = postgres.Sql;
export type Tx = postgres.TransactionSql;
export type Q = Db | Tx;

/** True once this process has connected to a hosted database. */
let remote = false;
/** Bytes this process has received from the database, read from its own sockets. Hosted plans bill or cap this. */
const wire = globalThis as unknown as { __catalystWire?: { ports: Set<number>; open: Set<Socket>; closed: number; noted: number } };
function meter() {
  if (wire.__catalystWire) return wire.__catalystWire;
  const m = (wire.__catalystWire = { ports: new Set<number>(), open: new Set<Socket>(), closed: 0, noted: 0 });
  subscribe("net.client.socket", (x) => {
    const s = (x as { socket: Socket }).socket;
    s.once("connect", () => {
      if (!m.ports.has(s.remotePort ?? 0)) return;
      m.open.add(s);
      s.once("close", () => {
        m.open.delete(s);
        m.closed += s.bytesRead;
      });
    });
  });
  return m;
}
export const received = () => {
  const m = meter();
  return [...m.open].reduce((n, s) => n + s.bytesRead, m.closed);
};
/** Adds what arrived since the last call to today's total. Web and worker each report their own share. */
export async function recordTransfer(sql: Db, now: Date) {
  const m = meter(),
    total = received(),
    n = total - m.noted;
  if (n < 1) return;
  m.noted = total;
  const day = now.toISOString().slice(0, 10),
    old = new Date(+now - 31 * 86_400_000).toISOString().slice(0, 10);
  await sql`insert into desk.settings values ('transfer', ${sql.json({ [day]: n })}, ${now}) on conflict (key) do update set updated_at = excluded.updated_at,
    value = (select jsonb_object_agg(k, v) from jsonb_each(desk.settings.value || jsonb_build_object(${day}::text, coalesce((desk.settings.value->>${day})::bigint, 0) + ${n}::bigint)) as e(k, v) where k > ${old})`;
}
/** `regenerable` skips the wait for each disk flush. Only ever used for simulated data. */
export function connect(url: string, max = 8, regenerable = false): Db {
  const u = new URL(url);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  const ca = authorityFor(u.hostname);
  remote ||= !local;
  meter().ports.add(Number(u.port || 5432));
  return postgres(url, {
    max,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: u.port !== "6543", // transaction poolers cannot hold named statements
    ssl: local ? false : { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    connection: { search_path: "desk", TimeZone: "UTC", ...(regenerable ? { synchronous_commit: "off" } : {}) },
    onnotice: () => {},
  });
}

/**
 * Supabase's session address allows 15 connections in total, and a hosted site can start more copies than that, so sign-in would fail at random.
 * Its transaction address, on another port of the same host, is meant for this.
 */
export function forServerless(url: string): string {
  const u = new URL(url);
  if (u.hostname.endsWith(".pooler.supabase.com") && (u.port || "5432") === "5432") u.port = "6543";
  return u.href;
}
const holder = globalThis as unknown as { __catalystDb?: Db; __catalystMode?: Promise<void> };
export function db(): Db {
  if (!holder.__catalystDb) {
    const e = env();
    if (!e.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
    holder.__catalystDb = connect(
      process.env.VERCEL ? forServerless(e.DATABASE_URL) : e.DATABASE_URL,
      process.env.VERCEL || e.RUNNER_MODE === "vercel" ? 2 : 8,
      e.APP_MODE === "demo",
    );
  }
  return holder.__catalystDb;
}
/** Refuse to run against a database created for the other mode. */
export async function assertMode(sql: Q, mode: "demo" | "research") {
  const [row] = await sql<{ mode: string }[]>`select mode from desk.app_meta where id = 1`;
  if (row?.mode !== mode) throw new Error(`Database is ${row?.mode ?? "uninitialised"}, but APP_MODE is ${mode}`);
}
export async function ready(): Promise<Db> {
  const sql = db();
  holder.__catalystMode ??= assertMode(sql, env().APP_MODE).catch((e) => {
    holder.__catalystMode = undefined;
    throw e;
  });
  await holder.__catalystMode;
  return sql;
}

const kept = new Map<string, { mark: string; rows: unknown }>();
const parts = new Map<string, { mark: string; asked: string; groups: Map<string, { mark: string; rows: object[] }> }>();
/**
 * For a large list that falls into groups, of which a few change at a time. The server first sends one fingerprint for everything. If that differs it sends
 * one for each group, and then only the groups that changed. Groups come back in the order they were asked for, each in the order of its own query.
 */
export async function cachedGroups<T extends object>(
  sql: Q,
  name: string,
  groups: string[],
  key: string,
  query: (ids: string[]) => postgres.PendingQuery<any>,
  always = false,
): Promise<T[]> {
  if (!always && !remote) return (await query(groups)) as unknown as T[];
  const had = parts.get(name),
    asked = groups.join(),
    each = () =>
      sql`select id, md5(string_agg(line, '|' order by line)) mark from (select ${sql(key)}::text id, cached_row::text line from (${query(groups)}) cached_row) x group by id`,
    all = (m: Map<string, { rows: object[] }>) => groups.flatMap((g) => (m.get(g)?.rows ?? []) as T[]),
    [whole] = await sql<{ mark: string }[]>`select md5(coalesce(string_agg(id || mark, '|' order by id), '')) mark from (${each()}) y`;
  if (had && had.mark === whole!.mark && had.asked === asked) return all(had.groups);
  const marks = (await each()) as unknown as { id: string; mark: string }[],
    stale = marks.filter((m) => had?.groups.get(m.id)?.mark !== m.mark).map((m) => m.id),
    fresh = stale.length
      ? Map.groupBy((await query(stale)) as unknown as object[], (r) => String((r as Record<string, unknown>)[key]))
      : new Map<string, object[]>(),
    now = new Map(
      marks.map((m) => [m.id, fresh.has(m.id) ? { mark: m.mark, rows: fresh.get(m.id)! } : had?.groups.get(m.id)] as const).filter(([, v]) => v),
    ) as Map<string, { mark: string; rows: object[] }>;
  parts.set(name, { mark: whole!.mark, asked, groups: now });
  return all(now);
}
/**
 * For large lists that rarely change. A remote server first sends a fingerprint of the exact result, and the rows only if it differs from the copy held here.
 * Hosted plans limit transfer. A local database has no such limit, so it is read directly.
 */
export async function cached<T extends readonly object[]>(
  sql: Q,
  name: string,
  query: () => postgres.PendingQuery<T & postgres.MaybeRow[]>,
  always = false,
): Promise<T> {
  if (!always && !remote) return (await query()) as unknown as T;
  const [r] = await sql<{ mark: string }[]>`select count(*) || ':' || md5(coalesce(string_agg(cached_row::text, '|'), '')) mark from (${query()}) cached_row`,
    hit = kept.get(name);
  if (hit?.mark === r!.mark) return hit.rows as T;
  const rows = (await query()) as unknown as T;
  kept.delete(name);
  kept.set(name, { mark: r!.mark, rows });
  if (kept.size > 200) kept.delete(kept.keys().next().value!);
  return rows;
}
