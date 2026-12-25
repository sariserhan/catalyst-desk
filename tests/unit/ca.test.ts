import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authorityFor } from "@/server/ca";
import { forServerless } from "@/server/db";
import { databaseUrl } from "../../scripts/lib";
it("trusts Supabase's authority for Supabase addresses only", () => {
  const c = new X509Certificate(authorityFor("aws-0-us-east-1.pooler.supabase.com")!);
  expect(c.fingerprint256).toBe("80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA");
  expect(authorityFor("db.abc.supabase.co")).toBeDefined();
  for (const h of ["supabase.com.evil.example", "evilsupabase.com", "db.example.com", "127.0.0.1"]) expect(authorityFor(h)).toBeUndefined();
});

describe("database address on a hosted site", () => {
  const at = (host: string) => databaseUrl("some.user", "x@y", host, "postgres");
  it("moves only Supabase's session pooler to its transaction port", () => {
    const want = at("aws-0-x.pooler.supabase.com:6543");
    expect(forServerless(at("aws-0-x.pooler.supabase.com:5432"))).toBe(want);
    expect(forServerless(at("aws-0-x.pooler.supabase.com"))).toBe(want);
    for (const host of ["aws-0-x.pooler.supabase.com:6543", "db.abc.supabase.co:5432", "pooler.supabase.com.evil.example:5432", "127.0.0.1:5432"])
      expect(forServerless(at(host))).toBe(at(host));
  });
  it("keeps every character of a password", () => {
    expect(decodeURIComponent(new URL(at("127.0.0.1:5432")).password)).toBe("x@y");
  });
});
it("has no address with a login written into it anywhere in the project", () => {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" })
    .split("\n")
    .filter((f) => /\.(ts|tsx|mjs|json|ya?ml|md|sql|xml|example)$/.test(f) && f !== "pnpm-lock.yaml" && existsSync(f));
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((f) => /[a-z]+:\/\/[^/\s"'`]*:[^/@\s"'`]+@/.test(readFileSync(f, "utf8")))).toEqual([]);
});
