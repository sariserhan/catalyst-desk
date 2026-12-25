import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hash, verify } from "@node-rs/argon2";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { decodeHash, encodeHash, envSchema, loadEnvFiles, validHash } from "@/server/env";
/** Disposable values only. */
const HEX = "0123456789abcdef".repeat(4),
  PW = "disposable test password",
  saved = { ...process.env };
let phc = "",
  dir = "";
const files = (own: string, demo = "", research = "") => {
  writeFileSync(join(dir, ".env"), own);
  if (demo) writeFileSync(join(dir, ".env.demo.local"), demo);
  if (research) writeFileSync(join(dir, ".env.research.local"), research);
};
const load = (preset: Record<string, string> = {}) => {
  process.env = { PATH: saved.PATH, NODE_ENV: "test", ...preset } as NodeJS.ProcessEnv;
  loadEnvFiles(dir);
  return process.env;
};
beforeAll(async () => {
  phc = await hash(PW, { memoryCost: 65_536, timeCost: 3, parallelism: 1 });
});
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "desk-env-"));
});
afterEach(() => {
  process.env = saved;
  rmSync(dir, { recursive: true });
});
describe("owner credentials", () => {
  it("accepts a standard Argon2id hash and 64-hex secrets exactly as written", async () => {
    expect(phc).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    for (const line of [phc, `'${phc}'`, `"${phc}"`, phc.replaceAll("$", "\\$"), phc.replaceAll("$", "$$$$"), encodeHash(phc)]) {
      files(`OWNER_PASSWORD_HASH=${line}\nSESSION_SECRET=${HEX}\nCRON_SECRET=${HEX}\n`);
      const e = envSchema.parse(load());
      expect(decodeHash(e.OWNER_PASSWORD_HASH!)).toBe(phc);
      expect(await verify(decodeHash(e.OWNER_PASSWORD_HASH!), PW)).toBe(true);
      expect([e.SESSION_SECRET, e.CRON_SECRET]).toEqual([HEX, HEX]);
    }
  });
  it("recovers the hash after the Next.js loader has expanded it", () => {
    files(`OWNER_PASSWORD_HASH=${phc}\n`);
    process.env = { PATH: saved.PATH, NODE_ENV: "production" } as NodeJS.ProcessEnv;
    const req = createRequire(createRequire(import.meta.url).resolve("next/package.json"));
    (req("@next/env") as { loadEnvConfig(dir: string, dev: boolean, log: object): void }).loadEnvConfig(dir, false, { info() {}, error() {} });
    // Some random hashes happen to survive the expansion. What must never happen is a changed one that still looks valid.
    const seen = process.env.OWNER_PASSWORD_HASH!;
    expect(seen === phc || !validHash(seen)).toBe(true);
    loadEnvFiles(dir);
    expect(process.env.OWNER_PASSWORD_HASH).toBe(phc);
  });
  it("rejects a damaged hash without repeating it", () => {
    const r = envSchema.safeParse({ OWNER_PASSWORD_HASH: "=19=65536,t=3,p=1" });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error!.issues)).not.toContain("65536");
  });
  it("prefers your login over a generated one", () => {
    files(`OWNER_PASSWORD_HASH=${phc}\n`, `OWNER_PASSWORD_HASH=${encodeHash("x")}\nSESSION_SECRET=${"g".repeat(40)}\n`);
    const e = load();
    expect(e.OWNER_PASSWORD_HASH).toBe(phc);
    expect(e.SESSION_SECRET).toBe("g".repeat(40));
  });
});
describe("which database is used", () => {
  const real = "DATABASE_URL=postgres://u@db.invalid/real\nAPP_ORIGIN=https://desk.invalid\n",
    local = (m: string) => `DATABASE_URL=postgres://u@127.0.0.1/catalyst_${m}\n`;
  it("the demo never takes the real one, even when Next.js offers it", () => {
    files(real, local("demo"));
    expect(load().DATABASE_URL).toContain("catalyst_demo");
    expect(load({ DATABASE_URL: "postgres://u@db.invalid/real" }).DATABASE_URL).toContain("catalyst_demo");
    expect(load().APP_ORIGIN).toBeUndefined();
    rmSync(join(dir, ".env.demo.local"));
    expect(load().DATABASE_URL).toBeUndefined();
  });
  it("research uses the one you named, or the bundled one when it is blank", () => {
    files(real, "", local("research"));
    expect(load({ APP_MODE: "research" }).DATABASE_URL).toContain("db.invalid");
    files("DATABASE_URL=\nAPP_MODE=research\n");
    expect(load().DATABASE_URL).toContain("catalyst_research");
    // Its own port, so the demo can run beside it.
    expect(load().APP_ORIGIN).toBe("http://127.0.0.1:3401");
    files(real);
    expect(load({ APP_MODE: "research" }).APP_ORIGIN).toBe("https://desk.invalid");
  });
});
