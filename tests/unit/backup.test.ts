import { expect, it } from "vitest";
import { surplus } from "../../scripts/lib";
it("removes only the oldest automatic copies of this mode", () => {
  const day = (n: number) => `research-2026-12-${String(n).padStart(2, "0")}T03-30-00-000Z.dump`,
    days = Array.from({ length: 12 }, (_, i) => day(i + 1)),
    others = ["research-before-update.dump", "demo-2026-01-01T00-00-00-000Z.dump", `${day(1)}.partial`, "notes.txt"];
  expect(surplus([...others, ...days].reverse(), "research", 10)).toEqual([day(1), day(2)]);
  expect(surplus(days.slice(0, 3), "research", 10)).toEqual([]);
});
