import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "./db";

/** Applies pending SQL files in order, then grants the restricted app role data access only. */
export async function migrate(url: string, mode: "demo" | "research", appRole?: string, dir = "migrations") {
  const sql = connect(url, 1);
  const applied: string[] = [];
  try {
    await sql`select pg_advisory_lock(727401)`;
    await sql.unsafe(`create schema if not exists desk;
      create table if not exists desk.schema_migrations (name text primary key, hash text not null, applied_at timestamptz not null default now())`);
    const done = new Map((await sql<{ name: string; hash: string }[]>`select name, hash from desk.schema_migrations`).map((r) => [r.name, r.hash]));
    for (const name of readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      const body = readFileSync(join(dir, name), "utf8");
      const hash = createHash("sha256").update(body).digest("hex");
      const previous = done.get(name);
      if (previous && previous !== hash) throw new Error(`${name} changed after it was applied`);
      if (previous) continue;
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into desk.schema_migrations (name, hash) values (${name}, ${hash})`;
      });
      applied.push(name);
    }
    await sql`insert into desk.app_meta (id, mode) values (1, ${mode}) on conflict do nothing`;
    const [meta] = await sql<{ mode: string }[]>`select mode from desk.app_meta where id = 1`;
    if (meta?.mode !== mode) throw new Error(`Refusing: this database belongs to ${meta?.mode} mode`);
    if (appRole) {
      if (!/^[a-z0-9_]+$/.test(appRole)) throw new Error("unsafe role name");
      await sql.unsafe(`grant usage on schema desk to "${appRole}";
        grant select, insert, update, delete on all tables in schema desk to "${appRole}";
        revoke insert, update, delete on desk.app_meta, desk.schema_migrations from "${appRole}";
        grant usage, select on all sequences in schema desk to "${appRole}";
        ${mode === "demo" ? `grant execute on function desk.reset_demo(), desk.save_demo_base(), desk.restore_demo_base() to "${appRole}";` : ""}`);
    }
    return applied;
  } finally {
    await sql.end();
  }
}
