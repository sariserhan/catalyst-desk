import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { migrate } from "@/server/migrate";
import { connect, type Db } from "@/server/db";
import { databaseUrl, COMPOSE_ENV, ensureDatabase, readEnvFile, secret } from "../../scripts/lib";
/** A new disposable database per file. Only names starting catalyst_test_ are ever dropped. */
export async function testDatabase(mode: "demo" | "research" = "research"): Promise<{ sql: Db; drop: () => Promise<void>; url: string; owner: string }> {
  const c = readEnvFile(COMPOSE_ENV);
  const admin = process.env.TEST_ADMIN_DATABASE_URL ?? databaseUrl("catalyst_admin", c.CATALYST_ADMIN_PASSWORD!, `127.0.0.1:${c.CATALYST_DB_PORT}`, "postgres");
  const name = `catalyst_test_${randomBytes(5).toString("hex")}`,
    passwords = { owner: secret(18), app: secret(18) };
  await ensureDatabase(admin, name, passwords);
  const url = (role: "owner" | "app") => {
    const u = new URL(admin);
    u.username = `${name}_${role}`;
    u.password = passwords[role];
    u.pathname = `/${name}`;
    return u.href;
  };
  await migrate(url("owner"), mode, `${name}_app`);
  const sql = connect(url("app"), 6, mode === "demo");
  return {
    sql,
    url: url("app"),
    owner: url("owner"),
    drop: async () => {
      await sql.end();
      const a = postgres(admin, { max: 1, onnotice: () => {} });
      await a.unsafe(`drop database "${name}" with (force)`);
      await a.unsafe(`drop role "${name}_app"`);
      await a.unsafe(`drop role "${name}_owner"`);
      await a.end();
    },
  };
}
