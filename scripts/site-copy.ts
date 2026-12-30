import { makeCopy, noteAll, track } from "../src/server/copy";
import { connect } from "../src/server/db";
import { loadEnvFiles } from "../src/server/env";
import { migrate } from "../src/server/migrate";
/** Prepares the website's database as a copy of the main one. Safe to repeat, and needed again after a new migration. */
const mode = loadEnvFiles(),
  { MIGRATION_DATABASE_URL: main, SITE_MIGRATION_DATABASE_URL: site, SITE_DATABASE_URL: reader } = process.env;
if (!main || !site || !reader) throw new Error("MIGRATION_DATABASE_URL, SITE_DATABASE_URL and SITE_MIGRATION_DATABASE_URL are needed");
const place = (u: string) => new URL(u).hostname + new URL(u).pathname;
if (place(main) === place(site)) throw new Error("The website's copy must be a different database from the main one");
const role = (u: string) => decodeURIComponent(new URL(u).username).split(".")[0]!;
const done = await migrate(site, mode, role(reader) === role(site) ? undefined : role(reader)),
  there = connect(site, 1),
  here = connect(main, 1);
try {
  if ((await here`select 1 from desk.app_meta where copy`).length) throw new Error("The main database is marked as a copy. Check the addresses");
  await makeCopy(there);
  await track(here);
  if (!(await there`select 1 from desk.issuers limit 1`).length) await noteAll(here);
  console.log(`The website's copy is ready. ${done.length ? `Applied ${done.join(", ")}` : "No pending migrations"}`);
} finally {
  await Promise.all([here.end(), there.end()]);
}
