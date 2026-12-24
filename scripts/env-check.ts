import { envSchema, loadEnvFiles } from "../src/server/env";
/** Names and status only. Values are never printed. */
const mode = loadEnvFiles(),
  r = envSchema.safeParse(process.env),
  bad = new Set(r.success ? [] : r.error.issues.map((i) => String(i.path[0]))),
  required = ["DATABASE_URL", "OWNER_PASSWORD_HASH", "SESSION_SECRET"];
console.log(`Mode: ${mode}`);
for (const k of Object.keys(envSchema.shape))
  console.log(`${(bad.has(k) ? "invalid" : process.env[k]?.trim() ? "configured" : "missing").padEnd(11)} ${k}${required.includes(k) ? " (required)" : ""}`);
if (bad.size || required.some((k) => !process.env[k]?.trim())) process.exitCode = 1;
