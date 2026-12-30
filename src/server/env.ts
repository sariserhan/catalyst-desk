import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";

const PHC = /^\$argon2id\$v=\d+\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/;
/** Generated hashes are stored base64url-encoded, which every env parser leaves alone. */
export const encodeHash = (hash: string) => Buffer.from(hash, "utf8").toString("base64url");
/** Accepts the standard "$argon2id$..." text as well, including the forms people use to protect "$" from other loaders. */
export function decodeHash(value: string): string {
  const v = value.trim().replaceAll("\\$", "$").replaceAll("$$", "$");
  return v.startsWith("$") ? v : Buffer.from(v, "base64url").toString("utf8");
}
export const validHash = (value: string) => PHC.test(decodeHash(value));
const LOGIN = ["OWNER_PASSWORD_HASH", "SESSION_SECRET", "CRON_SECRET"];
/** Settings in .env describe the real desk. The demo never takes its database or address from there. */
const REAL_ONLY = ["APP_MODE", "APP_ORIGIN", "RUNNER_MODE", "DATABASE_URL", "MIGRATION_DATABASE_URL", "SITE_DATABASE_URL", "SITE_MIGRATION_DATABASE_URL"];
/** Reads without expanding "$", then drops blanks so an empty line never hides a value from the other file. */
function readEnv(path: string): Record<string, string> {
  if (!existsSync(/*turbopackIgnore: true*/ path)) return {};
  return Object.fromEntries(
    Object.entries(parseEnv(readFileSync(/*turbopackIgnore: true*/ path, "utf8"))).filter((x): x is [string, string] => !!x[1]?.trim()),
  );
}
/** Shared by web, migrations, CLI and worker. Values already in the process win, then your login, then the mode's own file, then the rest of .env. */
export function loadEnvFiles(cwd = process.cwd()): "demo" | "research" {
  const skip = process.env.CATALYST_SKIP_ENV_FILES === "1",
    own = skip ? {} : readEnv(resolve(/*turbopackIgnore: true*/ cwd, ".env")),
    mode = (process.env.APP_MODE?.trim() || own.APP_MODE) === "research" ? "research" : "demo";
  if (skip) return mode;
  const generated = readEnv(resolve(/*turbopackIgnore: true*/ cwd, `.env.${mode}.local`)),
    shared = Object.fromEntries(Object.entries(own).filter(([k]) => mode === "research" || !REAL_ONLY.includes(k))),
    login = Object.fromEntries(Object.entries(own).filter(([k]) => LOGIN.includes(k))),
    // A database named in .env is a deliberate choice, so in research mode it beats the bundled one.
    merged: Record<string, string> = mode === "research" ? { ...generated, ...shared } : { ...shared, ...generated, ...login };
  // Next.js also reads .env, and can hand over a value the rules above would not have picked.
  const fromNext = (k: string) => mode === "demo" && REAL_ONLY.includes(k) && process.env[k] === own[k] && generated[k] !== undefined;
  for (const [k, v] of Object.entries(merged)) if (process.env[k] === undefined || fromNext(k)) process.env[k] = v;
  // The demo uses 3400, so both can run at once.
  if (mode === "research" && !process.env.APP_ORIGIN?.trim()) process.env.APP_ORIGIN = "http://127.0.0.1:3401";
  // A loader that expands "$" would have damaged the hash. The file still has the original.
  const hash = process.env.OWNER_PASSWORD_HASH;
  if (hash && !validHash(hash) && merged.OWNER_PASSWORD_HASH) process.env.OWNER_PASSWORD_HASH = merged.OWNER_PASSWORD_HASH;
  process.env.APP_MODE = mode;
  return mode;
}

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optional = z.preprocess(blank, z.string().optional());
const flag = z.preprocess(blank, z.enum(["true", "false"]).default("false")).transform((v) => v === "true");

export const envSchema = z.object({
  APP_MODE: z.preprocess(blank, z.enum(["demo", "research"]).default("demo")),
  APP_ORIGIN: z.preprocess(blank, z.url().default("http://127.0.0.1:3400")),
  RUNNER_MODE: z.preprocess(blank, z.enum(["worker", "vercel"]).default("worker")),
  DATABASE_URL: optional,
  MIGRATION_DATABASE_URL: optional,
  SITE_DATABASE_URL: optional,
  OWNER_PASSWORD_HASH: z.preprocess(
    blank,
    z.string().refine(validHash, "must be an Argon2id hash. If it was cut short, a loader expanded its $ signs").optional(),
  ),
  SESSION_SECRET: z.preprocess(blank, z.string().min(32).optional()),
  ENABLE_COLLECTION: flag,
  ENABLE_HOSTED_SCHEDULE: flag,
  CRON_SECRET: z.preprocess(blank, z.string().min(24).optional()),
  SEC_USER_AGENT: z.preprocess(
    blank,
    z
      .string()
      .regex(/\S+@\S+\.\S+/, "must include a real contact address")
      .optional(),
  ),
  ALPACA_API_KEY_ID: optional,
  ALPACA_API_SECRET_KEY: optional,
  FINNHUB_API_KEY: optional,
  ADANOS_API_KEY: optional,
  SENTISENSE_API_KEY: optional,
  SAM_GOV_API_KEY: optional,
  ENABLE_JETSTREAM: flag,
  OLLAMA_BASE_URL: z.preprocess(
    blank,
    z
      .url()
      .refine((u) => ["127.0.0.1", "localhost", "[::1]"].includes(new URL(u).hostname), "must be a loopback address")
      .optional(),
  ),
  OLLAMA_MODEL: optional,
  OLLAMA_NUM_CTX: z.preprocess(blank, z.coerce.number().int().min(4096).max(32_768).default(4096)),
  OLLAMA_NUM_THREAD: z.preprocess(blank, z.coerce.number().int().min(1).max(64).default(6)),
  DB_BUDGET_MB: z.preprocess(blank, z.coerce.number().int().min(50).default(300)),
  ADANOS_WINDOW_CAP: z.preprocess(blank, z.coerce.number().int().min(0).max(240).default(240)),
});
export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;
export function env(): Env {
  if (cached) return cached;
  loadEnvFiles();
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    // Names and rules only. Never echo a value.
    throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")} (${i.message})`).join(", ")}`);
  }
  return (cached = parsed.data);
}
export function resetEnvForTests() {
  cached = undefined;
}
