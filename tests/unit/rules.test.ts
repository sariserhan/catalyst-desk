import { describe, expect, it } from "vitest";
import { discussionSpike, trackRecord } from "@/domain/attention";
import { group, paired, sessionReturns, turnover } from "@/domain/compare";
import { validateEvents } from "@/domain/csv";
import { scheduledDate } from "@/domain/schedule";
import { splitFactor } from "@/domain/splits";
import { parseActions, parseOwnership } from "@/providers/keyed";
import { checkUrl } from "@/providers/http";

const NOW = new Date("2026-09-16T15:00:00Z");
describe("dates in announcements", () => {
  it("reads one explicit future date and nothing vaguer", () => {
    const f = (t: string) => scheduledDate(t, "2026-09-16");
    expect(f("Acme will report third quarter results on October 22, 2026. A call follows.")).toEqual({ kind: "earnings", date: "2026-10-22", binary: true });
    expect(f("The FDA has set a PDUFA target action date of December 1, 2026.")).toMatchObject({ kind: "regulatory", binary: true });
    expect(f("Acme will host an investor day on November 5, 2026.")).toMatchObject({ kind: "meeting", binary: false });
    for (const none of [
      "Acme reported third quarter results on July 22, 2026.",
      "Acme will report quarterly results in October.",
      "Acme will report quarterly results on February 30, 2027.",
      "Acme will report results for the quarter on October 22, 2029.",
    ])
      expect(f(none), none).toBeNull();
  });
});
describe("attention and sources", () => {
  it("needs five origins, three times the usual, and enough history", () => {
    expect(discussionSpike(6, [1, 0, 2, 1, 1]).spike).toBe(true);
    expect(discussionSpike(4, [0, 0, 0, 0, 0]).spike).toBe(false);
    expect(discussionSpike(9, [5, 5, 5, 5, 5]).spike).toBe(false);
    expect(discussionSpike(50, [1, 1]).spike).toBeNull();
  });
  it("does not praise a source for one success", () => {
    expect(trackRecord({ confirmed: 1, denied: 0, unresolved: 3 }).rate).toBeNull();
    expect(trackRecord({ confirmed: 6, denied: 4, unresolved: 9 })).toMatchObject({ rate: 0.6, resolved: 10 });
  });
});
describe("splits", () => {
  it("adjusts only prices stored before the split took effect", () => {
    const s = [{ instrumentId: "a", exDate: "2026-09-18", ratio: 4 }],
      early = new Date("2026-09-17T21:00:00Z"),
      late = new Date("2026-09-18T21:00:00Z");
    expect(splitFactor(s, "a", "2026-09-17", early, "2026-09-18")).toBe(4);
    expect(splitFactor(s, "a", "2026-09-17", early, "2026-09-17")).toBe(1);
    expect(splitFactor(s, "a", "2026-09-17", late, "2026-09-18")).toBe(1);
    expect(splitFactor(s, "b", "2026-09-17", early, "2026-09-18")).toBe(1);
  });
  it("reads the provider's fields and refuses changed ones", () => {
    const body = {
      corporate_actions: {
        forward_splits: [{ symbol: "A", ex_date: "2026-09-18", old_rate: 1, new_rate: 4 }],
        reverse_splits: [{ symbol: "B", ex_date: "2026-09-18", old_rate: 10, new_rate: 1 }],
        cash_dividends: [{ symbol: "C", ex_date: "2026-09-18", rate: 0.25 }],
      },
      next_page_token: null,
    };
    expect(parseActions(JSON.stringify(body)).rows.map((r) => [r.symbol, r.kind, r.ratio, r.cash])).toEqual([
      ["A", "split", 4, null],
      ["B", "split", 0.1, null],
      ["C", "dividend", null, 0.25],
    ]);
    expect(parseActions('{"corporate_actions":{}}').rows).toEqual([]);
    expect(() => parseActions('{"actions":[]}')).toThrow(/schema changed/);
  });
});
it("keeps derivative rows and footnotes apart from purchases", () => {
  const f =
    parseOwnership(`<ownershipDocument><issuer><issuerCik>320193</issuerCik></issuer><reportingOwner><reportingOwnerId><rptOwnerName>Doe</rptOwnerName></reportingOwnerId></reportingOwner>
    <derivativeTable><derivativeTransaction><securityTitle><value>Stock Option</value></securityTitle><transactionDate><value>2026-09-01</value></transactionDate><transactionCoding><transactionCode>P</transactionCode></transactionCoding></derivativeTransaction></derivativeTable>
    <footnotes><footnote id="F1">Granted under the plan.</footnote></footnotes></ownershipDocument>`);
  expect(f).toMatchObject({ purchase: false, transactions: [], derivatives: [{ code: "P", title: "Stock Option" }], footnotes: ["Granted under the plan."] });
});
describe("owner input", () => {
  it("approves one exact feed address, and still refuses unsafe ones", () => {
    const ok = "https://ir.example.com/feed.xml";
    expect(checkUrl(ok, [ok]).href).toBe(ok);
    for (const bad of ["https://ir.example.com/other", "http://ir.example.com/feed.xml", "https://ir.example.com:8443/feed.xml"])
      expect(() => checkUrl(bad, [ok])).toThrow();
    expect(() => checkUrl("http://169.254.169.254/x", ["http://169.254.169.254/x"])).toThrow(/HTTPS/);
  });
  it("reads an event file without inventing a time", () => {
    const h = "issuer,headline,public_url,published_at,notes",
      f = (r: string) => validateEvents(`${h}\n${r}`, NOW);
    expect(f("ZZ,Hello,https://a.com/1,2026-09-15,x").rows[0]).toMatchObject({ publishedAt: null, publishedDate: "2026-09-15" });
    expect(f("ZZ,Hello,https://a.com/1,2026-09-15T09:00:00-04:00,x").rows[0]!.publishedAt!.toISOString()).toBe("2026-09-15T13:00:00.000Z");
    for (const [row, why] of [
      ["ZZ,Hello,https://a.com/1,2026-09-15T09:00:00,x", /offset/],
      ["ZZ,Hello,javascript:alert(1),2026-09-15,x", /web address/],
      ["ZZ,Hello,https://a.com/1,2026-10-15,x", /future/],
      ["ZZ,,https://a.com/1,2026-09-15,x", /headline/],
    ] as const)
      expect(f(row).errors[0], row).toMatch(why);
  });
});
it("compares arms only on sessions both were measured", () => {
  const a = sessionReturns([
    { session: "1", equity: 100 },
    { session: "2", equity: 90 },
    { session: "2", equity: 110 },
    { session: "3", equity: 121 },
  ]);
  expect(a.map((x) => [x.session, Number(x.value.toFixed(6))])).toEqual([
    ["2", 0.1],
    ["3", 0.1],
  ]);
  expect(
    paired(a, [
      { session: "3", value: 0.05 },
      { session: "9", value: 1 },
    ]),
  ).toMatchObject({ n: 1, band: null });
  expect(turnover(500, 500, [1000, 1000])).toBe(1);
  expect(turnover(1, 1, [])).toBeNull();
  expect(
    group(
      [
        { ret: 0.1, spy: 0.02, sector: null },
        { ret: null, spy: null, sector: null },
      ],
      () => "k",
    )[0],
  ).toMatchObject({ n: 2, scored: 1, ret: 0.1, spy: 0.08, sector: null });
});
