import { spawnSync } from "node:child_process";
import { migrate } from "../src/server/migrate";
import { loadEnvFiles } from "../src/server/env";
import { databaseUrl, COMPOSE_ENV, composeArgs, ensureDatabase, envFile, mergeEnvFile, secret, type Mode } from "./lib";

const docker = (...args: string[]) => spawnSync("docker", composeArgs(...args), { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
/** Writes the missing database credentials first, then has Compose check its file, and only then starts anything. */
export function composeReady() {
  const saved = mergeEnvFile(COMPOSE_ENV, { CATALYST_ADMIN_PASSWORD: secret(), CATALYST_DB_PORT: "55470" }),
    r = docker("config", "--quiet");
  if (r.error) throw new Error("Docker was not found. Install it, or set DATABASE_URL to use your own PostgreSQL");
  if (r.status !== 0) throw new Error(`Compose rejected database/compose.yaml\n${r.stderr}`);
  return saved;
}
const loopback = (url: string) => ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);
/** Starts the bundled PostgreSQL unless another database is configured, then migrates. */
export async function dbUp(mode: Mode) {
  loadEnvFiles();
  const url = process.env.DATABASE_URL;
  if (url && !url.includes(`/catalyst_${mode}`)) {
    // Somebody else's server is only changed by the command made for that.
    if (!loopback(url)) return [];
    return migrate(process.env.MIGRATION_DATABASE_URL ?? url, mode);
  }
  const compose = composeReady(),
    up = docker("up", "-d", "--wait");
  if (up.status !== 0) throw new Error(`Docker could not start PostgreSQL. Set DATABASE_URL to use your own.\n${up.stderr}`);
  const saved = mergeEnvFile(envFile(mode), { DB_OWNER_PASSWORD: secret(24), DB_APP_PASSWORD: secret(24) });
  const at = `127.0.0.1:${compose.CATALYST_DB_PORT}`;
  const name = `catalyst_${mode}`;
  await ensureDatabase(databaseUrl("catalyst_admin", compose.CATALYST_ADMIN_PASSWORD!, at, "postgres"), name, {
    owner: saved.DB_OWNER_PASSWORD!,
    app: saved.DB_APP_PASSWORD!,
  });
  const owner = databaseUrl(`${name}_owner`, saved.DB_OWNER_PASSWORD!, at, name);
  const ready = mergeEnvFile(envFile(mode), {
    APP_MODE: mode,
    DATABASE_URL: databaseUrl(`${name}_app`, saved.DB_APP_PASSWORD!, at, name),
    MIGRATION_DATABASE_URL: owner,
  });
  process.env.DATABASE_URL ??= ready.DATABASE_URL;
  process.env.MIGRATION_DATABASE_URL ??= ready.MIGRATION_DATABASE_URL;
  return migrate(owner, mode, `${name}_app`);
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const mode: Mode = loadEnvFiles();
  if (process.argv.includes("--check")) {
    composeReady();
    console.log("Compose configuration is valid. Credentials are in database/.env");
    process.exit(0);
  }
  const applied = await dbUp(mode);
  console.log(`${mode} database ready. ${applied.length ? `Applied ${applied.join(", ")}` : "No pending migrations."}`);
}
