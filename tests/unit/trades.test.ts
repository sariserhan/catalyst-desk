import { expect, it } from "vitest";
import { actOf, daysBetween, gather, runsIt, type CongressTrade } from "@/domain/trades";
const t = (o: Partial<CongressTrade> = {}): CongressTrade => ({
  symbol: "AAA",
  who: "Pat Example",
  seat: "House",
  owner: null,
  side: "buy",
  low: 1001,
  high: 15000,
  traded: "2026-12-01",
  told: "2026-12-20",
  ...o,
});
it("does not call shares kept back for tax a sale", () => {
  expect(["P", "S", "F", "M", "G", "A", "J", null].map(actOf)).toEqual(["buy", "sell", "tax", "options", "gift", "grant", "other", "other"]);
});
it("tells people who run a company from funds that own part of it", () => {
  expect(["EVP, CHIEF OPERATIONS OFFICER", "Director", "Chief Executive Officer, 10% Owner"].map(runsIt)).toEqual([true, true, true]);
  expect(["10% Owner", "Director, 10% Owner", "", null].map(runsIt)).toEqual([false, false, false, false]);
});
it("adds new Congress trades to the old ones without repeating them", () => {
  const all = gather([t(), t({ symbol: "OLD", told: "2026-08-01" })], [t(), t({ owner: "Spouse" }), t({ symbol: "NEW", told: "2026-12-23" })], "2026-09-25");
  expect(all.map((x) => [x.symbol, x.owner])).toEqual([
    ["NEW", null],
    ["AAA", null],
    ["AAA", "Spouse"],
  ]);
  expect(gather([], [t(), t({ low: 5 })], "2026-01-01", 1)).toHaveLength(1);
  expect(daysBetween("2026-11-30", "2026-12-22")).toBe(22);
});
