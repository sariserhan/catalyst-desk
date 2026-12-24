import { migrate } from "../src/server/migrate";
import { loadEnvFiles } from "../src/server/env";
import { dbUp } from "./db-up";

/** Uses MIGRATION_DATABASE_URL when it is set, otherwise the bundled local database. */
const mode = loadEnvFiles();
const url = process.env.MIGRATION_DATABASE_URL;
const app = process.env.DATABASE_URL ? decodeURIComponent(new URL(process.env.DATABASE_URL).username).split(".")[0]! : "";
const owner = url ? decodeURIComponent(new URL(url).username).split(".")[0]! : "";
const applied = url ? await migrate(url, mode, app && app !== owner && /^[a-z0-9_]+$/.test(app) ? app : undefined) : await dbUp(mode);
console.log(`${mode} database: ${applied.length ? `applied ${applied.join(", ")}` : "no pending migrations"}`);
