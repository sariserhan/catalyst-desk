import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, statSync } from "node:fs";
import { rename } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { authorityFor } from "../src/server/ca";
import { loadEnvFiles } from "../src/server/env";
import { composeArgs } from "./lib";

/** Writes one compressed copy of the current mode's database. Older copies are never removed. */
export async function backup(dir = "backups"): Promise<string> {
  const mode = loadEnvFiles();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  const u = new URL(process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL);
  const name = u.pathname.slice(1);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = `${dir}/${mode}-${new Date().toISOString().replace(/[:.]/g, "-")}.dump`;
  const flags = ["--format=custom", "--no-owner", "--schema=desk"];
  const bundled = name === `catalyst_${mode}` && u.hostname === "127.0.0.1";
  // The password travels in the environment, never on the command line.
  const child = bundled
    ? spawn("docker", composeArgs("exec", "-T", "postgres", "pg_dump", "-U", "catalyst_admin", ...flags, name), {
        stdio: ["ignore", "pipe", "inherit"],
      })
    : spawn("pg_dump", [...flags, "-h", u.hostname, "-p", u.port || "5432", "-U", decodeURIComponent(u.username), name], {
        stdio: ["ignore", "pipe", "inherit"],
        env: {
          ...process.env,
          PGPASSWORD: decodeURIComponent(u.password),
          PGSSLMODE: u.hostname === "127.0.0.1" ? "prefer" : "verify-full",
          ...(authorityFor(u.hostname) ? { PGSSLROOTCERT: "deploy/supabase-ca.crt" } : {}),
        },
      });
  const exit = new Promise<number>((r) => child.on("error", () => r(127)).on("exit", (c) => r(c ?? 1)));
  await pipeline(child.stdout, createWriteStream(`${file}.partial`, { mode: 0o600 }));
  if (await exit) throw new Error("pg_dump failed or is not installed. The partial file was kept for inspection");
  await rename(`${file}.partial`, file);
  return file;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const file = await backup();
  console.log(`Saved ${file}, ${(statSync(file).size / 1e6).toFixed(1)} MB. Check it with pnpm db:restore-check`);
}
