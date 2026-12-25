import { describe, expect, it } from "vitest";
import { matchIssuers } from "@/domain/identity";
const company = (id: string, ...names: string[]) => [
    { issuerId: id, kind: "symbol", norm: id.toLowerCase() },
    ...names.map((norm) => ({ issuerId: id, kind: "name", norm })),
  ],
  ALL = [...company("V", "visa"), ...company("BP", "bp p l c", "bp plc"), ...company("ONON", "on ag"), ...company("ORN", "orion"), ...company("OEC", "orion")],
  found = (text: string, about: string[] = []) => matchIssuers(text, ALL, about).map((m) => `${m.issuerId} ${m.status}`);
const cases: [string, string[], string[]][] = [
  [
    "V linked",
    [
      "Can Stronger Online Spending Support Visa's Growth in 2027?",
      "Visa Sees Canadian E-Commerce Growth Outpace U.S.: A Growth Catalyst?",
      "Visa and Mastercard settle with merchants over swipe fees",
      "Visa Inc. raises its dividend",
      "Visa stock slips after Justice Department antitrust suit",
      "Visa: Cross-border payments jumped over the holidays",
    ],
    [
      "Trump Raises H-1B Visa Fee to $100,000",
      "Student Visa Holders Face New Rules",
      "China extends visa-free entry for Europeans",
      "New Visa Restrictions Hit Tech Hiring",
      "He lost his visa and his payments stopped",
      "Gold Card Visa Opens to Investors",
    ],
  ],
  [
    "BP linked",
    [
      "High Oil Prices Persist: Will BP's Energy Business Gain?",
      "BP to sell Castrol stake to Stonepeak",
      "Shell denies it is in talks to buy BP",
      "XOM, CVX, BP & SHEL will make the most of the favorable scenario for oil",
      "BP plc names a new chair",
    ],
    ["Fed cuts by 25 BP, stocks rise", "New pill lowers BP in patients with hypertension", "GBP/USD falls", "Treasury yields up 5 bp on oil fears"],
  ],
  [
    "ONON linked",
    [
      "On Holding AG raises its outlook",
      "On Holding stock jumps after record quarter",
      "Is On Running taking sneaker sales from Nike?",
      "Nike vs. Hoka and On: who wins the shoe race",
      "Roger Federer-backed On's sales soar on demand for running shoes",
      "On Holding (NYSE: ONON) reports results",
    ],
    [
      "Fed Focused On Holding Rates Steady",
      "Warren Buffett On Holding Stocks Forever",
      "New EPA rules on ag chemicals",
      "How SpaceX, ANT And Others Look On Stocktwits",
      "Nike And On Track For A Rebound",
      "Tesla bets on running robotaxis",
      "ON's AI data center revenues are growing rapidly",
    ],
  ],
  [
    "ORN linked",
    ["Orion Group Holdings wins $100 million marine construction contract", "Orion lands Navy drydock work at Pearl Harbor"],
    ["NASA's Orion capsule returns from the moon", "Orion Energy Systems wins LED lighting order", "Orion raises carbon black prices"],
  ],
  [
    "OEC linked",
    ["Orion S.A. raises prices for specialty carbons", "Orion to idle a carbon black plant", "Orion Engineered Carbons names a new CEO"],
    ["NASA's Orion capsule returns from the moon", "Orion Group Holdings wins dredging work", "Orion Properties cuts its dividend"],
  ],
];
describe.each(cases)("%s", (want, yes, no) => {
  it.each(yes)("is about it: %s", (text) => expect(found(text)).toEqual([want]));
  it.each(no)("is not: %s", (text) => expect(found(text)).not.toContain(want));
});
it("does not even ask about the travel document or a rate cut", () => {
  expect(
    ["Student Visa Holders Face New Rules", "He waited a year for a visa", "Fed cuts by 25 BP", "Orion's belt, a constellation"].map((x) => found(x)),
  ).toEqual([[], [], [], []]);
});
it("asks when the words point both ways, or nowhere", () => {
  expect(found("H-1B visa: Visa and Mastercard back foreign workers")).toEqual(["V quarantined"]);
  expect(found("Visa Opens New Office in Atlanta")).toEqual(["V quarantined"]);
});
it("never takes ON Semiconductor for On", () => expect(found("ON's AI data center revenues are growing; its shares rise")).toEqual([]));
it("believes the source when it filed the story under the ticker", () => {
  expect(found("Visa Opens New Office in Atlanta", ["V"])).toEqual(["V linked"]);
  expect(found("Fed holds rates", ["V"])).toEqual([]);
});
