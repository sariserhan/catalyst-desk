import { afterAll, beforeAll, expect, it } from "vitest";
import { acquire, release } from "@/runner/lease";
import { reserve, scansRemaining, settle } from "@/runner/quota";
import type { Db } from "@/server/db";
import { testDatabase } from "./db";
let sql: Db, drop: () => Promise<void>;
const now = new Date("2026-12-01T12:00:00Z"),
  days = (n: number) => new Date(now.getTime() + n * 86_400_000);
beforeAll(async () => {
  ({ sql, drop } = await testDatabase());
}, 60_000);
afterAll(() => drop?.());
const ask = (provider: string, cap: number, o = {}) => reserve(sql, { provider, cap, cost: 1, purpose: "scan", now, ...o });
it("holds the ceiling under simultaneous refreshes, then frees it after 31 days", async () => {
  const r = await Promise.all(Array.from({ length: 30 }, () => ask("a", 10)));
  expect(r.filter(Boolean)).toHaveLength(10);
  expect(await ask("a", 10, { now: days(20) })).toBeNull();
  expect(await ask("a", 10, { now: days(32) })).not.toBeNull();
});
it("keeps scheduled scans ahead of discretionary calls", async () => {
  expect(scansRemaining(now, days(31))).toBe(124);
  expect(await ask("b", 240, { purpose: "investigation", reserveForScans: 240 })).toBeNull();
  expect(await ask("b", 240, { purpose: "investigation", reserveForScans: 124 })).not.toBeNull();
});
it("obeys a lower provider limit and its remaining count", async () => {
  const r = (await ask("c", 240))!;
  await settle(sql, r, { "x-ratelimit-limit-monthly": "250", "x-ratelimit-remaining-monthly": "1", "x-ratelimit-reset-monthly": days(10).toISOString() });
  expect(await ask("c", 240)).not.toBeNull();
  expect(await ask("c", 240)).toBeNull();
});
it("gives a lease to one holder", async () => {
  const got = await Promise.all(["x", "y", "z"].map((h) => acquire(sql, "tick", h, 30)));
  expect(got.filter(Boolean)).toHaveLength(1);
  const holder = ["x", "y", "z"][got.findIndex(Boolean)]!;
  await release(sql, "tick", holder);
  expect(await acquire(sql, "tick", "next", 30)).toBeGreaterThan(1);
});
