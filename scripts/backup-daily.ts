import { spawnSync } from "node:child_process";
import { readdirSync, rmSync, statSync } from "node:fs";
import { alert } from "../src/engine/journal";
import { etDate } from "../src/domain/time";
import { ready } from "../src/server/db";
import { loadEnvFiles } from "../src/server/env";
import { backup } from "./backup";
import { surplus } from "./lib";
/** Saves a copy, proves that this copy restores, and only then removes the oldest automatic copies. Copies you made yourself are never touched. */
const DIR = "backups/daily",
  KEEP = 30,
  mode = loadEnvFiles(),
  now = new Date();
try {
  const file = await backup(DIR),
    check = spawnSync("node_modules/.bin/tsx", ["scripts/restore-check.ts", file], { encoding: "utf8", env: process.env });
  if (check.status) throw new Error("the new copy did not restore. Older copies were kept");
  console.log(check.stdout.trim());
  const old = surplus(readdirSync(DIR), mode, KEEP);
  for (const f of old) rmSync(`${DIR}/${f}`);
  console.log(`Saved ${file}, ${(statSync(file).size / 1e6).toFixed(1)} MB. Removed ${old.length} older automatic copies`);
  const sql = await ready();
  await sql`update desk.alerts set acked_at = ${now} where kind = 'backup' and acked_at is null`;
  await sql.end();
} catch (x) {
  console.error(`Backup failed: ${(x as Error).message}`);
  process.exitCode = 1;
  // If the database itself is down, the log and the failed unit are the record.
  try {
    const sql = await ready();
    await alert(
      sql,
      {
        key: `backup:${etDate(now)}`,
        kind: "backup",
        severity: "urgent",
        title: "The daily backup failed",
        body: "It tries again shortly. Details: journalctl --user -u catalyst-backup",
      },
      now,
    );
    await sql.end();
  } catch {
    console.error("The app could not be told, because its database did not answer");
  }
}
