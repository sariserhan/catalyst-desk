import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import postgres from "postgres";

export type Mode = "demo" | "research";
/** Puts a database address together from its parts, so no line of source ever looks like a saved login. */
export function databaseUrl(user: string, password: string, at: string, name: string): string {
  const u = new URL(`postgres://${at}/${name}`);
  u.username = user;
  u.password = password;
  return u.href;
}
export const secret = (bytes = 32) => randomBytes(bytes).toString("base64url");
/** Compose reads only this folder, so nothing in the app's .env is ever parsed or expanded by Docker. */
export const COMPOSE_ENV = "database/.env";
export const composeArgs = (...args: string[]) => ["compose", "--env-file", COMPOSE_ENV, "-f", "database/compose.yaml", ...args];
export const envFile = (mode: Mode) => `.env.${mode}.local`;

export function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .flatMap((line) => {
        const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
        return m ? [[m[1]!, m[2]!]] : [];
      }),
  );
}
/** Adds missing values only. An existing credential is never replaced here. */
export function mergeEnvFile(path: string, values: Record<string, string>) {
  const merged = { ...values, ...Object.fromEntries(Object.entries(readEnvFile(path)).filter(([, v]) => v !== "")) };
  writeFileSync(
    path,
    Object.entries(merged)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n",
    { mode: 0o600 },
  );
  chmodSync(path, 0o600);
  return merged;
}

/** Creates an owner role, a restricted app role and one database. Safe to repeat. */
export async function ensureDatabase(adminUrl: string, name: string, passwords: { owner: string; app: string }) {
  if (!/^[a-z][a-z0-9_]{2,50}$/.test(name)) throw new Error("unsafe database name");
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    for (const [suffix, password] of [
      ["owner", passwords.owner],
      ["app", passwords.app],
    ] as const) {
      const role = `${name}_${suffix}`;
      if (!/^[A-Za-z0-9_-]+$/.test(password)) throw new Error("unexpected password alphabet");
      const [found] = await admin`select 1 from pg_roles where rolname = ${role}`;
      await admin.unsafe(`${found ? "alter" : "create"} role "${role}" login password '${password}'`);
    }
    const [found] = await admin`select 1 from pg_database where datname = ${name}`;
    if (!found) await admin.unsafe(`create database "${name}" owner "${name}_owner"`);
    await admin.unsafe(`revoke all on database "${name}" from public`);
    await admin.unsafe(`grant connect on database "${name}" to "${name}_app"`);
  } finally {
    await admin.end();
  }
}

/** Automatic copies beyond the newest `keep`. Any other file in the folder is ignored. */
export const surplus = (files: string[], mode: Mode, keep: number) =>
  files
    .filter((f) => new RegExp(`^${mode}-\\d{4}-\\d\\d-\\d\\dT[\\d-]+Z\\.dump$`).test(f))
    .sort()
    .slice(0, -keep);
