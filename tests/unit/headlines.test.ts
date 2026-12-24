import { describe, expect, it } from "vitest";
import { dealTarget, extract, sameStep } from "@/domain/extract";
import { companyKey, matchIssuers, socialMatches, subjectsOf } from "@/domain/identity";
/** Wording seen from the live sources on the first day of collection. */
const row = (issuerId: string, kind: string, norm: string) => ({ issuerId, kind, norm }),
  aliases = [
    ...(
      [
        ["UVV", "universal"],
        ["INTJ", "intelligent"],
        ["AMZN", "amazon com"],
        ["MANU", "manchester united"],
        ["LINK", "interlink electronics"],
        ["MA", "mastercard"],
        ["NVDA", "nvidia"],
        ["AAPL", "apple"],
        ["SNDK", "sandisk"],
        ["BBY", "best buy"],
        ["CARS", "cars com"],
        ["LMT", "lockheed martin"],
        ["RRX", "regal rexnord"],
        ["SO", "southern"],
        ["A", "agilent technologies"],
      ] as const
    ).flatMap(([s, n]) => [row(s, "symbol", s.toLowerCase()), row(s, "name", n)]),
  ];
const social = (t: string) => socialMatches(t, aliases).map((m) => m.issuerId),
  news = (t: string, about: string[] = []) =>
    subjectsOf(t, "", aliases, false, about)
      .filter((m) => m.status === "linked")
      .map((m) => m.issuerId),
  family = (t: string) => extract(t, "", { tier: "accountable" }).family;
describe("public posts", () => {
  it.each([
    "BirdNET: I heard a bird! Image: Adam Jackson, CC0 1.0 Universal (avicommons)",
    "With universal healthcare you no longer pay premiums. Earnings are taxed less.",
    "Hegseth is an average intelligent one",
    "Rain jacket, $60.00 https://www.amazon.com/dp/B0X?tag=x",
    "There’s one novel I read, Last Contract of Isako. www.amazon.com/dp/0316568651",
    "Manchester United SHOULD have been awarded a penalty against Crystal Palace",
    "Shorts liquidated $3.0M $BTC 54% $ETH 20% $LINK +0.6%",
    "Pedo CEO suddenly rolls out an update while Mastercard's attacking creators",
    "$A trades at 0.66 while US shares are up",
    "PlayStation 5 back in stock at Best Buy, $649.99. Investors love it",
  ])("ignores: %s", (t) => expect(social(t)).toEqual([]));
  it("keeps posts that are about the company", () => {
    expect(social("$MA extended its streak to five sessions")).toEqual(["MA"]);
    expect(social("Regal Rexnord saw revenue fall 1.6% to $5.9 billion")).toEqual(["RRX"]);
    expect(social("Capital One acquires Cars.com")).toEqual(["CARS"]);
    expect(socialMatches("Mastercard is hiring", aliases, true)).toHaveLength(1);
  });
});
describe("company names in headlines", () => {
  it("settles a short or everyday name only with support", () => {
    expect(news("Nvidia CEO speaks at a school")).toEqual([]);
    expect(news("Nvidia CEO speaks at a school", ["NVDA"])).toEqual(["NVDA"]);
    expect(news("Sandisk (SNDK) signs supply deal")).toEqual(["SNDK"]);
    expect(news("Why Is Nvidia Stock Falling")).toEqual(["NVDA"]);
    expect(news("Apple harvest is late")).toEqual([]);
    expect(news("Centrus Energy or Nano Nuclear?", ["NVDA"])).toEqual([]);
  });
  it("reads a filed name that ends in The", () => {
    expect(companyKey("Southern Company (The)")).toBe("southern");
    expect(matchIssuers("Union Pacific And Norfolk Southern: The Merger", aliases).filter((m) => m.status === "linked")).toEqual([]);
  });
});
describe("headlines that are not events", () => {
  it.each([
    "Space DC-DC Converter Market Forecast to Grow from $65.36 Million (2026) to $134.43 Million by 2032, Profiling Texas Instruments",
    "Hospital Supplies - Global Market Size, Shares, Trends and Forecast 2026-2031",
    "Global Diaphragm Pacing Therapy Systems Market to Reach US$9.3 Billion by 2032",
    "Why Is Medtronic (MDT) Down 2.8% Since Last Earnings Report?",
    "CrowdStrike (CRWD) Up 20.2% Since Last Earnings Report: Can It Continue?",
    "Boston Scientific: Looking Beyond The 2027 Earnings Trough",
    "Is GE Vernova (GEV) Fully Priced After Its Dividend And Buyback Boost?",
    "Europe’s economic outlook for 2027: Which industries will thrive and will consumers feel better off?",
    "Bank of America’s CEO Targets “$250 Billion” of Data Center and Power Financing. Its Growth Now Rides on AI",
    "Any Investor Could Have Made Money on Palo Alto’s Earnings, If They Looked",
    "3 ETFs For Owning Moderna After Its FDA Cancer Vaccine Review",
    "SanDisk Faces NAND Price Doubts—Here’s What 2027 Contracts Protect",
    "Palantir Stock Hinges On Contracts, Not Sales Growth",
    "Robinhood chief executive lands potential $17 billion pay package",
    "Adobe Q4 Earnings: Management Admits Customer Loss (Rating Downgrade)",
    "Wells Fargo: Higher Rates Support Earnings, But Risks Remain",
    "‘We Could See Deal Talks Resume After the New Year,’ Says The Future Fund’s Gary Black of a SpaceX Merger",
    "Meta Platforms (META) Shares Soared Following Launch of Consumer AI Agent Muse",
    "Apple (AAPL): iPhone, Wearables, and Mac Sales Beat Expectations Ahead of Major Launch Cycle",
  ])("ignores: %s", (t) => expect(family(t)).toBe("other"));
  it.each([
    ["Lockheed Martin (LMT) Lands $276 Million F 35 Contract Modification", "contract"],
    ["Acme awarded $90 million Navy work", "contract"],
    ["Palo Alto Networks to acquire Terra Security to tackle AI security threats", "merger"],
    ["Boston Scientific wins conditional EU approval for Penumbra buy", "regulatory"],
    ["Credo Technology (CRDO) Appoints Jeff Richardson As Independent Director", "management"],
    ["AMD CEO Lisa Su Sold $16 Million of Stock Last Week", "insider"],
    ["Acme raises full-year revenue outlook", "guidance"],
    ["Acme cuts its 2027 profit forecast", "guidance"],
    ["Acme names Dana Lee chief executive", "management"],
    ["Acme reports third-quarter results", "earnings"],
    ["Acme beats earnings estimates", "earnings"],
    ["Synopsys (SNPS) Launches Sentaurus II For Semiconductor R And D", "product"],
    ["Acme shares rise after FDA approval", "regulatory"],
    ["Spotify to acquire podcast maker", "merger"],
  ])("keeps: %s", (t, f) => expect(family(t)).toBe(f));
  it("names the company being bought", () => {
    for (const t of [
      "Palo Alto Networks to acquire Terra Security to tackle AI security threats",
      "Palo Alto Networks To Acquire Terra Security To Strengthen AI Cybersecurity Push",
      "Palo Alto Networks to Acquire Terra Security, Bringing Agentic Offensive Security to Defenders",
    ])
      expect(dealTarget(t)).toBe("Terra Security");
    expect(dealTarget("AppLovin to Acquire Criteo in $1.5 Billion All-Cash Deal")).toBe("Criteo");
    expect(dealTarget("Acme completes acquisition")).toBeNull();
  });
});
describe("posts that are not events", () => {
  const post = (t: string) => extract(t, "", { tier: "social" }).family;
  it.each([
    "President Trump Signs Farm Bills, Capital One acquires Cars.com, ICP may purchase Ford Motor Plant (PODCAST)",
    "$LOGI Logitech combines strong free cash flow with an attractive valuation, although disruptions threaten near-term earnings.",
    "$OWL offers an attractive long-term opportunity, but dilution threatens per-share returns",
    "$SYM offers an asymmetric setup below its 20d SMA. Earnings were last reported Nov 23.",
    "Uber Technologies beat earnings estimates in 7 of its last 12 reports",
    "$ANT is a $2 trillion company with no earnings-per-share for at least two years",
  ])("ignores: %s", (t) => expect(post(t)).toBe("other"));
  it.each([
    ["Ares Management agreed on December 24 to acquire XPLR Infrastructure at $11.00 per unit", "merger"],
    ["Acme signed a $50 million supply agreement. Attractive valuation, not financial advice", "contract"],
    ["US FDA clears new CAR-T therapy for blood cancer", "regulatory"],
    ["$ACME reports Q4 earnings, looks undervalued", "earnings"],
  ])("keeps: %s", (t, f) => expect(post(t)).toBe(f));
  it("does not take a former name for the company that has it now", () => {
    const known = [row("NEE", "name", "nextera energy"), row("ARES", "name", "ares management")],
      ids = (t: string) => matchIssuers(t, known).map((m) => m.issuerId);
    expect(ids("Ares Management to acquire XPLR Infrastructure, formerly known as NextEra Energy Partners, at $11.00")).toEqual(["ARES"]);
    expect(ids("NextEra Energy, formerly FPL Group, raises its dividend")).toEqual(["NEE"]);
  });
});
describe("one regulatory step told several ways", () => {
  const a = "FDA Accepts Merck, Moderna's Filing for Personalized Cancer Therapy",
    same = (x: string, y: string) => sameStep({ title: x, body: "" }, { title: y, body: "" }, "Moderna, Inc.");
  it("joins headlines that share a product or partner", () => {
    expect(same(a, "Safety debate overshadows Cullinan data; FDA begins review of Merck, Moderna vaccine")).toBe(true);
    expect(same(a, "Moderna (MRNA) Gets FDA Priority Review For Personalized Melanoma Vaccine")).toBe(true);
  });
  it("joins one approval when each headline names something different", () => {
    const post = {
        title: "US FDA clears new CAR-T therapy for blood cancer. Developed by Gilead Sciences' subsidiary Kite Pharma in partnership with Arcellx",
        body: "",
      },
      jump = {
        title: "Gilead Sciences shares jump 3% after FDA approves blood cancer treatment",
        body: "American regulators approved a treatment that formed the centrepiece of its $7.8 billion acquisition of Arcellx.",
      },
      drug = {
        title: "Gilead Sciences rises after FDA grants accelerated approval to Zenddmya",
        body: "Shares rose in premarket trading Tuesday after the U.S. Food and Drug Administration granted accelerated approval to Zenddmya for multiple myeloma.",
      },
      rival = {
        title: "Legend Biotech plunges after FDA approves rival Gilead’s Arcellx-developed therapy",
        body: "Shares fell in premarket trading on Tuesday after the U.S. Food and Drug Administration approved a Gilead Sciences cell therapy for multiple myeloma.",
      },
      other = {
        title: "FDA approves Gilead Sciences HIV shot",
        body: "Shares rose in premarket trading on Tuesday after the U.S. Food and Drug Administration approved the injection.",
      },
      gilead = (x: typeof drug, y: typeof drug) => sameStep(x, y, "Gilead Sciences, Inc.");
    expect(gilead(post, jump)).toBe(true);
    expect(gilead(jump, rival)).toBe(true);
    expect(gilead(rival, drug)).toBe(true);
    for (const x of [post, jump, drug, rival]) expect(gilead(x, other)).toBe(false);
  });
  it("keeps other steps and other products apart", () => {
    expect(same(a, "FDA approves Merck, Moderna personalized cancer therapy")).toBe(false);
    expect(same(a, "FDA rejects Moderna personalized cancer therapy")).toBe(false);
    expect(same(a, "FDA accepts Moderna filing for flu shot")).toBe(false);
  });
});
