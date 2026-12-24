import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { hash } from "@node-rs/argon2";
import { encodeHash, loadEnvFiles } from "../src/server/env";
import { envFile, mergeEnvFile, readEnvFile, secret, type Mode } from "./lib";
/** Never replaces an existing login unless asked to. Returns the new password only when it generated one. */
export async function ensureOwner(mode: Mode, chosen?: string, replace = false): Promise<string | null> {
  const file = envFile(mode),
    cur = readEnvFile(file),
    own = readEnvFile(".env");
  if (own.OWNER_PASSWORD_HASH) {
    if (replace) throw new Error("OWNER_PASSWORD_HASH is set in .env and is used for sign-in. Remove it there first, then run this again");
    // Your own login is used as it is. Only what it lacks is filled in.
    mergeEnvFile(file, {
      APP_MODE: mode,
      ...(own.SESSION_SECRET ? {} : { SESSION_SECRET: secret(48) }),
      ...(own.CRON_SECRET ? {} : { CRON_SECRET: secret(32) }),
    });
    return null;
  }
  if (cur.OWNER_PASSWORD_HASH && cur.SESSION_SECRET && !replace) return null;
  const password = chosen ?? secret(15),
    encoded = encodeHash(await hash(password, { memoryCost: 65_536, timeCost: 3, parallelism: 1 }));
  if (replace)
    writeFileSync(
      file,
      Object.entries(cur)
        .filter(([k]) => !["OWNER_PASSWORD_HASH", "SESSION_SECRET"].includes(k))
        .map(([k, v]) => `${k}=${v}`)
        .join("\n") + "\n",
      { mode: 0o600 },
    );
  mergeEnvFile(file, {
    APP_MODE: mode,
    APP_ORIGIN: `http://127.0.0.1:${mode === "demo" ? 3400 : 3401}`,
    OWNER_PASSWORD_HASH: encoded,
    SESSION_SECRET: secret(48),
    CRON_SECRET: secret(32),
  });
  return chosen ? null : password;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const mode: Mode = loadEnvFiles();
  if (readEnvFile(".env").OWNER_PASSWORD_HASH) await ensureOwner(mode, undefined, true);
  let quiet = false;
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal so the password is typed privately");
  const rl = createInterface({
    input: process.stdin,
    output: new Writable({
      write(c, _e, cb) {
        if (!quiet) process.stdout.write(c);
        cb();
      },
    }),
    terminal: true,
  });
  const ask = async (q: string) => {
    process.stdout.write(q);
    quiet = true;
    const a = await rl.question("");
    quiet = false;
    process.stdout.write("\n");
    return a;
  };
  const a = await ask(`New password for ${mode} (12 or more characters): `),
    b = await ask("Repeat it: ");
  rl.close();
  if (a.length < 12 || a !== b) throw new Error("Passwords must match and have at least 12 characters");
  await ensureOwner(mode, a, true);
  console.log(`Saved to ${envFile(mode)}. Existing sessions end when the app restarts.`);
}
