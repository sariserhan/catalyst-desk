import type { Db } from "@/server/db";
/** Database time decides, so clock drift between machines cannot create two holders. */
export async function acquire(sql: Db, name: string, holder: string, seconds: number): Promise<number | null> {
  const [r] = await sql<
    { token: string }[]
  >`insert into desk.leases (name, holder, expires_at) values (${name}, ${holder}, clock_timestamp() + make_interval(secs => ${seconds}))
    on conflict (name) do update set holder = excluded.holder, token = desk.leases.token + 1, expires_at = excluded.expires_at
    where desk.leases.expires_at < clock_timestamp() or desk.leases.holder = excluded.holder returning token`;
  return r ? Number(r.token) : null;
}
export async function release(sql: Db, name: string, holder: string) {
  await sql`update desk.leases set expires_at = clock_timestamp() - interval '1 second' where name = ${name} and holder = ${holder}`;
}
