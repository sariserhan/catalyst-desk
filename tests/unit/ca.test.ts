import { X509Certificate } from "node:crypto";
import { expect, it } from "vitest";
import { authorityFor } from "@/server/ca";
it("trusts Supabase's authority for Supabase addresses only", () => {
  const c = new X509Certificate(authorityFor("aws-0-us-east-1.pooler.supabase.com")!);
  expect(c.fingerprint256).toBe("80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA");
  expect(authorityFor("db.abc.supabase.co")).toBeDefined();
  for (const h of ["supabase.com.evil.example", "evilsupabase.com", "db.example.com", "127.0.0.1"]) expect(authorityFor(h)).toBeUndefined();
});
