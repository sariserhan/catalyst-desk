import { describe, expect, it } from "vitest";
import { roleOf } from "@/components/format";
import { businessLinks, nameIndex, reportText } from "@/domain/links";
import { latestAnnual, parseEarnings } from "@/providers/keyed";
const names = nameIndex(
  [
    "nvidia",
    "walmart",
    "micron technology",
    "apple",
    "wayfair",
    "apa",
    "nasdaq",
    "aptiv",
    "norfolk southern",
    "self made",
    "starbucks",
    "microsoft",
    "evernorth health services",
    "quantinuum",
    "general motors",
    "western digital",
    "cencora",
    "mckesson",
  ].map((norm) => ({
    issuerId: norm,
    kind: "name",
    norm,
  })),
);
const read = (html: string) => businessLinks(reportText(html), names, "self made").map((l) => [l.kind, l.issuerId]);
describe("companies named in an annual report", () => {
  it("reads customers, suppliers and competitors with the sentence that says so", () => {
    const html =
      "<p>Our largest customer, Walmart&nbsp;Inc., represented approximately 16% of net sales in 2025.</p><p>Our key suppliers include Micron Technology, Inc. and others in Asia.</p><p>Our principal competitors include NVIDIA and several private companies.</p>";
    expect(read(html)).toEqual([
      ["customer", "walmart"],
      ["supplier", "micron technology"],
      ["competitor", "nvidia"],
    ]);
    expect(businessLinks(reportText(html), names, "")[0]!.sentence).toBe(
      "Our largest customer, Walmart Inc., represented approximately 16% of net sales in 2025.",
    );
  });
  it("does not make a link out of a passing mention", () => {
    for (const s of [
      "In South Dakota v. Wayfair, Inc., U.S. states may tax sales to customers who live there even without a store.",
      "Under the APA, our largest customers have generally agreed to purchase the remaining commitments of others.",
      "Our common stock is listed on Nasdaq, and our largest customers are not among its other listed companies.",
      "Before that he served as president of Walmart, one of our largest customers, for more than ten years.",
      "Our ten largest customers, some of whom are supplied by distributors, buy an apple or two every single year.",
      "The mergers may make it difficult for the Company and Norfolk Southern to keep the managers it depends on.",
      "Our principal competitors include Self Made and a number of private companies in several other countries.",
    ])
      expect([s, read(`<p>${s}</p>`)]).toEqual([s, []]);
  });
  it("counts money coming in only from the company named right after it", () => {
    for (const s of [
      "We also sell with partners such as Apple, Inc. and generate revenue from in-store amenities such as Starbucks and our own cafes.",
      "The agreements require us to make royalty payments to Microsoft based on the number of units or revenue from downloaded content.",
      "We increased fee revenue from the expansion of services to existing clients and customers, including solutions provided by Evernorth Health Services.",
      "Corporate and All Other includes revenue from the majority-owned investment in Quantinuum and several smaller activities.",
      "BHA maintains franchise agreements with 26 makers and derives much of its revenue from the Toyota/Lexus, General Motors and Honda brands.",
      "Adjusted revenue is total revenue excluding total revenue from Quantinuum, which was combined with ours last year.",
      "Following our separation from Western Digital, the Company has maintained relationships with other key suppliers of its own.",
      "For example, NVIDIA relies on suppliers such as Taiwan Semiconductor Manufacturing Company for the making of its chips.",
      "Starbucks reported higher revenue from customers in the region, which had no effect on our own results this year.",
    ])
      expect([s, read(`<p>${s}</p>`)]).toEqual([s, []]);
    for (const [s, who] of [
      ["Sales to Walmart Inc. and its affiliates represent approximately 16% of our total sales in 2026, 2025 and 2024.", ["walmart"]],
      ["We recognized approximately 67% of our revenue from our top customer, Microsoft, for the year ended December 31, 2025.", ["microsoft"]],
      ["The segment began generating revenue from sales of magnetic products to General Motors Company in the first quarter of 2025.", ["general motors"]],
      ["Our product sales to three large wholesalers, McKesson Corporation and Cencora, Inc., each accounted for more than 10%.", ["mckesson", "cencora"]],
    ] as const)
      expect(read(`<p>${s}</p>`)).toEqual(who.map((w) => ["customer", w]));
  });
  it("leaves out a name that two companies share", () => {
    const two = nameIndex([
      { issuerId: "1", kind: "name", norm: "acme systems" },
      { issuerId: "2", kind: "name", norm: "acme systems" },
    ]);
    expect(businessLinks("Our largest customers include Acme Systems, Inc. and several others in Europe.", two, "")).toEqual([]);
  });
  it("reads a link the other way round on the other company's page", () => {
    expect(roleOf({ kind: "supplier", outward: true })).toBe("supplier");
    expect(roleOf({ kind: "supplier", outward: false })).toBe("customer");
    expect(roleOf({ kind: "competitor", outward: false })).toBe("competitor");
  });
});
describe("documented shapes", () => {
  const list = (doc: string) =>
    JSON.stringify({
      filings: {
        recent: {
          form: ["4", "10-K", "10-K"],
          accessionNumber: ["1", "0000012345-26-000007", "2"],
          primaryDocument: ["a.xml", doc, "b.htm"],
          filingDate: ["2026-12-01", "2026-02-10", "2025-02-10"],
        },
      },
    });
  it("finds the newest annual report and refuses an odd file name", () => {
    expect(latestAnnual(list("x-20251231.htm"), "0000012345")).toEqual({
      url: "https://www.sec.gov/Archives/edgar/data/12345/000001234526000007/x-20251231.htm",
      filed: "2026-02-10",
    });
    expect(latestAnnual(list("../../etc.htm"), "0000012345")).toBeNull();
    expect(() => latestAnnual("{}", "1")).toThrow();
  });
  it("reads earnings dates, keeps an unknown hour unknown, and notices a changed format", () => {
    const row = (hour: string) => ({ symbol: "A", date: "2027-01-21", hour, epsEstimate: null });
    expect(parseEarnings(JSON.stringify({ earningsCalendar: [row("bmo"), row("amc"), row("")] })).map((r) => r.when)).toEqual(["before", "after", null]);
    expect(() => parseEarnings('{"error":"no access"}')).toThrow();
  });
});
