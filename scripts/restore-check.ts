import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import postgres from "postgres";
import { loadEnvFiles } from "../src/server/env";
import { databaseUrl, COMPOSE_ENV, composeArgs, readEnvFile } from "./lib";

/** Restores a backup into a new throwaway database, compares it, then removes only that database. */
const mode = loadEnvFiles();
const file =
  process.argv[2] ??
  readdirSync("backups")
    .filter((f) => f.startsWith(`${mode}-`) && f.endsWith(".dump"))
    .sort()
    .map((f) => `backups/${f}`)
    .at(-1);
if (!file || !existsSync(file)) throw new Error("No backup found. Run pnpm db:backup first");
const c = readEnvFile(COMPOSE_ENV);
if (!c.CATALYST_ADMIN_PASSWORD) throw new Error("The bundled database is needed for this check. Run pnpm db:up");
const url = (db: string) => databaseUrl("catalyst_admin", c.CATALYST_ADMIN_PASSWORD!, `127.0.0.1:${c.CATALYST_DB_PORT}`, db);
const name = `catalyst_test_restore_${randomBytes(4).toString("hex")}`;
const admin = postgres(url("postgres"), { max: 1, onnotice: () => {} });
try {
  await admin.unsafe(`create database "${name}"`);
  const r = spawnSync(
    "docker",
    composeArgs("exec", "-T", "postgres", "pg_restore", "-U", "catalyst_admin", "--no-owner", "--no-privileges", "--exit-on-error", "-d", name),
    { input: readFileSync(file), stdio: ["pipe", "ignore", "pipe"], maxBuffer: 1e8 },
  );
  if (r.status) throw new Error(`Restore failed: ${r.stderr.toString().slice(0, 500)}`);
  const sql = postgres(url(name), { max: 1, connection: { search_path: "desk" }, onnotice: () => {} });
  const [n] =
    await sql`select (select mode from app_meta) mode, (select count(*)::int from schema_migrations) migrations, (select count(*)::int from decisions) decisions, (select count(*)::int from fills) fills, (select count(*)::int from positions) positions,
    (select count(*)::int from fills f left join positions p on p.id = f.position_id where p.id is null) orphans`;
  await sql.end();
  if (n!.mode !== mode || n!.orphans) throw new Error("The restored copy is not consistent");
  console.log(`${file} restores cleanly: ${n!.migrations} migrations, ${n!.decisions} decisions, ${n!.positions} positions, ${n!.fills} fills`);
} finally {
  await admin.unsafe(`drop database if exists "${name}" with (force)`);
  await admin.end();
}
