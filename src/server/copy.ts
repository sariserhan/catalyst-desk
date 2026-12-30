import type { Db } from "./db";
import { isOffline } from "./offline";
/** Every table the website's copy holds, each after the ones it refers to. */
export const COPIED = [
  ...["issuers", "instruments", "type_exceptions", "aliases", "relationships", "sources", "connectors", "quota_buckets", "quota_ledger", "fetch_runs", "jobs"],
  ...["coverage_gaps", "audit_log", "origin_groups", "documents", "document_issuers", "configs", "events", "claims", "evidence", "event_transitions"],
  ...["calendar_events", "attention", "financial_facts", "sessions", "daily_bars", "intraday_bars", "quotes", "corporate_actions", "halts", "eligibility"],
  ...["watchlist", "decisions", "analyses", "annotations", "accounts", "positions", "orders", "fills", "position_reviews", "shadow_observations", "outcomes"],
  ...["equity_marks", "alerts", "saved_searches", "settings", "import_batches"],
];
/** Each side keeps its own: sign-ins, locks, the demo clock and this list of changes. */
export const APART = ["app_meta", "schema_migrations", "sim_clock", "leases", "auth_sessions", "login_attempts", "changes"];
/** Settings that describe one side only. */
const OWN_SETTINGS = ["transfer", "transfer_site", "visits"];
const FROZEN = new Set(["decisions", "fills", "event_transitions", "shadow_observations", "configs"]);
/** Numbers for rows made on the website start here, so they never meet one made by the worker. */
const SITE_IDS = 1_000_000_000_000;
const ROWS = 400,
  AT_ONCE = 20_000,
  TRIES = 10;
interface Shape {
  key: string[];
  columns: string[];
}
type Shapes = Map<string, Shape>;
export async function shapes(sql: Db): Promise<Shapes> {
  const rows = await sql<{ t: string; key: string[]; columns: string[] }[]>`
    select c.relname t, (select array_agg(attname::text order by attnum) from pg_attribute where attrelid = c.oid and attnum > 0 and not attisdropped and attgenerated = '') columns,
      (select array_agg(a.attname::text order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum = any(
        (select x.indkey::int2[] from pg_index x where x.indrelid = c.oid and x.indisunique and x.indpred is null order by x.indisprimary desc, x.indexrelid limit 1)::int2[])) key
    from pg_class c where c.relnamespace = 'desk'::regnamespace and c.relkind = 'r'`;
  return new Map(rows.map((r) => [r.t, { key: r.key, columns: r.columns }]));
}
/** Starts noting changes. Needs the role that owns the tables. */
export async function track(owner: Db) {
  const all = await shapes(owner);
  for (const t of COPIED)
    await owner.unsafe(
      `create or replace trigger noted after insert or update or delete on desk.${t} for each row execute function desk.note_change(${all
        .get(t)!
        .key.map((k) => `'${k}'`)
        .join(", ")})`,
    );
}
/** Turns a database into the website's copy. Needs the role that owns the tables. */
export async function makeCopy(owner: Db) {
  await track(owner);
  await owner.begin(async (tx) => {
    await tx`update desk.app_meta set copy = true`;
    // The copy drops old decisions, so a newer one cannot insist on the one before it.
    await tx`alter table desk.decisions drop constraint if exists decisions_supersedes_id_fkey`;
    const seqs = await tx<{ seq: string }[]>`select pg_get_serial_sequence('desk.' || quote_ident(table_name), column_name) seq from information_schema.columns
      where table_schema = 'desk' and column_default like 'nextval%' and table_name <> 'changes'`;
    for (const { seq } of seqs)
      await tx`select setval(${seq}::regclass, greatest(${SITE_IDS}::bigint, (select last_value from pg_sequences where schemaname || '.' || sequencename = ${seq})))`;
  });
}
/** Counts every row as new, to fill an empty copy. */
export async function noteAll(sql: Db) {
  const all = await shapes(sql);
  for (const t of COPIED)
    await sql.unsafe(
      `insert into desk.changes (tbl, key) select '${t}', (select jsonb_object_agg(k, to_jsonb(r) -> k) from unnest($1::text[]) k) from desk.${t} r`,
      [all.get(t)!.key],
    );
}
export async function isCopy(sql: Db): Promise<boolean> {
  return (await sql<{ copy: boolean }[]>`select copy from desk.app_meta where id = 1`)[0]?.copy ?? false;
}
interface Change {
  key: string;
  ids: string[];
}
const list = (xs: string[]) => xs.map((x) => `"${x}"`).join(", ");
/**
 * Brings every noted change from one database to the other, as the row stands now. A change is only forgotten once it has arrived, and bringing one twice does
 * no harm. `keep` names rows that changed on the receiving side too and must not be overwritten.
 */
export async function carry(
  from: Db,
  to: Db,
  all: Shapes,
  o: { toSite: boolean; keep?: Set<string>; stop?: AbortSignal; log?: (m: string) => void },
): Promise<{ sent: number; removed: number; failed: number; more: boolean }> {
  const noted = await from<{ tbl: string; key: string; ids: string[]; own: boolean }[]>`
      select tbl, key::text, array_agg(id::text) ids, tbl = 'settings' and key->>'key' = any(${OWN_SETTINGS}) own
      from (select id, tbl, key from desk.changes where tries < ${TRIES} order by id limit ${AT_ONCE}) c group by tbl, key`,
    done = { sent: 0, removed: 0, failed: 0, more: noted.reduce((n, r) => n + r.ids.length, 0) >= AT_ONCE },
    forget = (cs: Change[]) => from`delete from desk.changes where id = any(${cs.flatMap((c) => c.ids)}::bigint[])`,
    own = noted.filter((r) => r.own),
    by = Map.groupBy(
      noted.filter((r) => !r.own && !o.keep?.has(`${r.tbl}|${r.key}`)),
      (r) => r.tbl,
    ),
    gone = new Map<string, Change[]>();
  if (own.length) await forget(own);
  /** Everything together, or one by one if a single row stands in the way. Returns what did not arrive. */
  const each = async (cs: Change[], put: (cs: Change[]) => Promise<unknown>): Promise<Change[]> => {
    try {
      await put(cs);
      return [];
    } catch (e) {
      if (isOffline(e) || o.stop?.aborted) throw e;
      if (cs.length > 1) {
        const half = Math.ceil(cs.length / 2);
        return [...(await each(cs.slice(0, half), put)), ...(await each(cs.slice(half), put))];
      }
      o.log?.(`one change could not be copied yet: ${(e as Error).message}`);
      return cs;
    }
  };
  const settle = async (cs: Change[], put: (cs: Change[]) => Promise<unknown>) => {
    const bad = await each(cs, put),
      good = cs.filter((c) => !bad.includes(c));
    if (good.length) await forget(good);
    if (bad.length) await from`update desk.changes set tries = tries + 1 where id = any(${bad.flatMap((c) => c.ids)}::bigint[])`;
    done.failed += bad.length;
    return good.length;
  };
  const match = (key: string[], a: string, b: string) => key.map((k) => `${a}."${k}" is not distinct from ${b}."${k}"`).join(" and ");
  for (const t of COPIED) {
    const cs = by.get(t) ?? [],
      { key, columns } = all.get(t)!,
      rest = columns.filter((c) => !key.includes(c)),
      wanted = `jsonb_populate_recordset(null::desk.${t}, $1::text::jsonb)`;
    // Older rows first, so one that ends comes before the one that takes its place.
    cs.sort((a, b) => Number(BigInt(a.ids[0]!) - BigInt(b.ids[0]!)));
    for (let i = 0; i < cs.length; i += ROWS) {
      if (o.stop?.aborted) return { ...done, more: true };
      const part = cs.slice(i, i + ROWS),
        rows = await from.unsafe<{ key: string; row: string }[]>(
          `select (select jsonb_object_agg(k, to_jsonb(x) -> k) from unnest($2::text[]) k)::text key, ((to_jsonb(x) - 'tsv')${t === "decisions" && o.toSite ? ` || '{"supersedes_id":null}'::jsonb` : ""})::text "row"
            from ${wanted} w join desk.${t} x on ${match(key, "x", "w")}`,
          [`[${part.map((c) => c.key).join(",")}]`, key],
        ),
        found = new Map(rows.map((r) => [r.key, r.row])),
        here = part.filter((c) => found.has(c.key)),
        missing = part.filter((c) => !found.has(c.key));
      if (missing.length) gone.set(t, [...(gone.get(t) ?? []), ...missing]);
      if (here.length)
        done.sent += await settle(here, (some) =>
          to.begin(async (tx) => {
            await tx`select set_config('desk.carried', '1', true)`;
            await tx.unsafe(
              `insert into desk.${t} (${list(columns)}) select ${list(columns)} from ${wanted} on conflict (${list(key)}) do ${
                FROZEN.has(t) || !rest.length ? "nothing" : `update set ${rest.map((c) => `"${c}" = excluded."${c}"`).join(", ")}`
              }`,
              [`[${some.map((c) => found.get(c.key)!).join(",")}]`],
            );
          }),
        );
    }
  }
  for (const t of [...COPIED].reverse()) {
    const cs = gone.get(t) ?? [];
    for (let i = 0; i < cs.length; i += ROWS)
      done.removed += await settle(cs.slice(i, i + ROWS), (some) =>
        to.begin(async (tx) => {
          await tx`select set_config('desk.carried', '1', true)`;
          await tx.unsafe(
            `delete from desk.${t} x using jsonb_populate_recordset(null::desk.${t}, $1::text::jsonb) w where ${match(all.get(t)!.key, "x", "w")}`,
            [`[${some.map((c) => c.key).join(",")}]`],
          );
        }),
      );
  }
  return done;
}
/** What the owner did on the website comes first, then everything new goes there. */
export async function exchange(main: Db, site: Db, all: Shapes, stop?: AbortSignal, log?: (m: string) => void) {
  const back = await carry(site, main, all, { toSite: false, stop, log }),
    waiting = await site<{ k: string }[]>`select distinct tbl || '|' || key::text k from desk.changes`,
    out = await carry(main, site, all, { toSite: true, keep: new Set(waiting.map((w) => w.k)), stop, log });
  return { back, out };
}
/** Replaced decisions and old quarter-hour prices leave the copy. The main database keeps every decision. */
export async function prune(site: Db, now: Date) {
  if (!(await isCopy(site))) throw new Error("only the website's copy may be trimmed");
  const [size] = await site<{ mb: number }[]>`select (pg_database_size(current_database()) / 1048576)::int mb`,
    ago = (d: number) => new Date(+now - d * 86_400_000);
  return site.begin(async (tx) => {
    await tx`select set_config('desk.carried', '1', true)`;
    const d = await tx`delete from desk.decisions d where d.decided_at < ${ago(size!.mb > 350 ? 3 : 7)}
        and exists (select 1 from desk.decisions n where n.event_id = d.event_id and (n.decided_at, n.id) > (d.decided_at, d.id))
        and not exists (select 1 from desk.positions p where p.decision_id = d.id) and not exists (select 1 from desk.analyses a where a.decision_id = d.id)
        and not exists (select 1 from desk.outcomes o where o.event_id = d.event_id and o.decided_at = d.decided_at)`,
      b = await tx`delete from desk.intraday_bars where session_date < ${ago(35).toISOString().slice(0, 10)}`;
    return { decisions: d.count, bars: b.count, mb: size!.mb };
  });
}
