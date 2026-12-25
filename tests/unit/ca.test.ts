import { X509Certificate } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authorityFor } from "@/server/ca";
import { forServerless } from "@/server/db";
it("trusts Supabase's authority for Supabase addresses only", () => {
  const c = new X509Certificate(authorityFor("aws-0-us-east-1.pooler.supabase.com")!);
  expect(c.fingerprint256).toBe("80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA");
  expect(authorityFor("db.abc.supabase.co")).toBeDefined();
  for (const h of ["supabase.com.evil.example", "evilsupabase.com", "db.example.com", "127.0.0.1"]) expect(authorityFor(h)).toBeUndefined();
});

describe("database address on a hosted site", () => {
  it("moves only Supabase's session pooler to its transaction port", () => {
    expect(forServerless("postgres://a.b:p%40ss@aws-0-x.pooler.supabase.com:5432/postgres")).toBe(
      "postgres://a.b:p%40ss@aws-0-x.pooler.supabase.com:6543/postgres",
    );
    expect(forServerless("postgres://a:b@aws-0-x.pooler.supabase.com/postgres")).toContain(":6543/");
    for (const same of [
      "postgres://a:b@aws-0-x.pooler.supabase.com:6543/postgres",
      "postgres://a:b@db.abc.supabase.co:5432/postgres",
      "postgres://a:b@pooler.supabase.com.evil.example:5432/postgres",
      "postgres://a:b@127.0.0.1:5432/postgres",
    ])
      expect(forServerless(same)).toBe(same);
  });
});
