# Data sources

Checked against official pages and live responses on **2026-12-24**. This is a personal research tool. Sources marked † are for personal or non-commercial use: get a fresh rights and regulatory review before showing this to anyone else.

| Source                                                                                       | Used for                                                                                                                                                               | How often                                                                           | Kept                                    | Limits applied here                                                   |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------- |
| [SEC EDGAR](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data) | Filings, exhibits, ownership forms, company facts, issuer map, industry codes, customers, suppliers and competitors named in annual reports                            | About every 2 minutes on filing days                                                | Facts, link, short excerpt              | 2 requests a second for all jobs, identified client                   |
| [Nasdaq Trader halts](https://www.nasdaqtrader.com/Trader.aspx?id=TradeHaltRSS)              | Halts and resumptions                                                                                                                                                  | At most once a minute in market hours                                               | Halt times and codes                    |                                                                       |
| Nasdaq Trader symbol files                                                                   | Listed names and security types                                                                                                                                        | Daily                                                                               | Directory                               |                                                                       |
| Ten publisher feeds (below)                                                                  | Announcements                                                                                                                                                          | 5 to 15 minutes                                                                     | Headline, excerpt, link                 | Cache validators, per-host pacing                                     |
| [Alpaca](https://docs.alpaca.markets/us/docs/about-market-data-api) †                        | Calendar, daily and 15-minute bars (all exchanges, at least 16 minutes old), quotes (IEX only), splits and dividends                                                   | Quotes each minute in market hours. Market screen once per session                  | Bars. Quotes for 4 days                 | 100 calls a minute, 30 live symbols, two fixed hosts, no order routes |
| [Finnhub](https://finnhub.io/docs/api) †                                                     | Market and company news, market value in US dollars, expected earnings dates, kind of share when the exchange file does not say                                        | News rotates. Market value weekly. Earnings dates twice a day. Kinds of share daily | News 90 days                            | 30 calls a minute                                                     |
| [Adanos](https://adanos.com/docs/rate-limits) †                                              | X and Reddit totals per ticker, up to three short extracts                                                                                                             | Two scans per session, plus a few checks a day, unproven stories first              | Totals 60 days, extracts 30             | 240 calls per window (250 free)                                       |
| [SentiSense](https://sentisense.ai/docs/api/) †                                              | Market mood, top story headlines, how much a stock is talked about, where and in what tone, 30 days of mood, links to posts, insider and Congress trades. No post text | At most 40 calls each trading day (12 of them stocks), 950 in 31 days               |
| [ApeWisdom](https://apewisdom.io/api/) †                                                     | Reddit mention counts                                                                                                                                                  | At most twice an hour                                                               | 60 days                                 | Rolling totals, shown only as a change in attention                   |
| [Bluesky Jetstream](https://bsky.network/docs/jetstream/)                                    | Posts naming a tracked company beside market wording, plus accounts you choose                                                                                         | Live while the worker runs                                                          | 30 days, removed when deleted at source | Unrelated posts are dropped before storage                            |
| [Hacker News](https://github.com/HackerNews/API)                                             | New stories, and up to 10 replies when a story names a listed company                                                                                                  | Every 5 minutes                                                                     | 30 days                                 |                                                                       |
| [SAM.gov](https://open.gsa.gov/api/get-opportunities-public-api/)                            | Awards and procurement notices                                                                                                                                         | Daily                                                                               | Notice, link                            | Up to 3 pages a day                                                   |
| [ClinicalTrials.gov](https://clinicaltrials.gov/data-about-studies/learn-about-api)          | Registry changes for up to 40 watched healthcare companies                                                                                                             | Daily                                                                               | Notice, link                            |                                                                       |

**Publisher feeds:** Federal Reserve, FDA press releases, Justice Department, CISA, NASA, War Department contracts, NVIDIA, Lockheed Martin, Apple and Microsoft. Add others in Settings.

## The Talk page

- Stocks are ranked by how far today's count is above their own normal, not by fame. Normal is SentiSense's 30-day average, or this app's own average of earlier Reddit counts once it has five days of them. Before that, the count a day earlier is used. When the whole Reddit list is busier than usual, that part is taken out.
- Counts under 10 are ignored, and Reddit counts for tickers that are everyday words (IT, NOW, YOU, DTE) are not ranked.
- "Real news found" means this app holds a confirmed story about the company from the last seven days. It does not prove that the story caused the talk.
- Talk, mood and outside headlines never change a score, a story's status or a trading rule.
- SentiSense allows personal research and use inside an application that earns no money. Its [API terms](https://sentisense.ai/agreement/api-terms/) forbid building a competing product that replicates its core, and showing its data in a paid product needs a license. Read them again before anyone else gets access.

## Home, Stories, Markets and Feeds

These pages show the whole market. Nothing on them changes a score or a trading rule. Their lists are stored as they are among the settings, each replacing the one before it, and are hidden after ten days without a new one.

| Shown                                           | Source                                                                                              | Read                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Map of the 100 largest companies, 28 funds      | Alpaca snapshots of all exchanges, 15 minutes late                                                  | Every 15 minutes in market hours, once after the close |
| Biggest moves and heavy trading                 | This app's own daily prices                                                                         | Worked out when the page opens                         |
| Interest rates                                  | [US Treasury](https://home.treasury.gov/treasury-daily-interest-rate-xml-feed), no key              | Every 6 hours                                          |
| Consumer prices, unemployment                   | [Bureau of Labor Statistics](https://www.bls.gov/developers/) public API, no key, 25 requests a day | Every 12 hours                                         |
| Results dates                                   | Finnhub calendar                                                                                    | As before                                              |
| Stories                                         | SentiSense, 40 kept                                                                                 | 4 times a day                                          |
| Market summary                                  | SentiSense, written by its computer and not checked here                                            | 2 times a day                                          |
| X and Reddit links                              | SentiSense, 40 newest that name a company, no text                                                  | 3 times a day                                          |
| Substack and YouTube links, products, options   | SentiSense                                                                                          | Once a day                                             |
| Large investors, tone about the Federal Reserve | SentiSense, five largest flows each way                                                             | Once a week                                            |
| News and Bluesky feeds                          | This app's own documents, at most four per company                                                  | As they arrive                                         |

- The map needs a company's value. Finnhub gives it in dollars only for some foreign companies, and the app never works one out, so a few large foreign names are missing.
- On X an author is named only when SentiSense rates the account as a reliable publication. Private people are not named.
- Options are shown to read the mood. The app never trades them.
- Form 3, 4, 5 and 144 filings and changed ownership schedules are genuine, but they do not explain a price move, so they are never offered as the reason for one.

## The Insiders page

- The free plan shows the five largest insider buys and sells of 30 days, companies where several insiders bought, and the five newest Congress trades. Congress trades are kept for 90 days, so the list grows but is not complete.
- Two single stocks are read each trading day, pinned ones first, and each at most once a week.
- Trades are named by their official SEC code. Shares kept back for tax (code F) are not shown as sales.
- Purchases found in the SEC's own Form 4 filings are listed separately, with a link to the form.
- None of this changes a score, a story's status or a trading rule.

## What this does not cover

- X and Reddit coverage is partial. A count is not a post. When Adanos supplies extracts, up to three are shown for private reading, without user names, and they never affect a score. Buttons open native X and Reddit searches in your browser.
- Current quotes are from one exchange (IEX). Their spread can differ from the national best price.
- Short or everyday company names (Apple, Target, Universal) are matched only beside their ticker, a company suffix, or a provider's own ticker label. Some real mentions are missed or wait under "Needs your review".
- Market-size reports, law-firm notices, opinion pieces, analyst ratings, fund letters, investment cases, news roundups and questions are stored but do not become events.
- Headlines about the same regulatory step join one event when they share a product or partner. A company's routine Form 4 filings (grants, exercises, sales) also join one event. An open-market purchase always stays separate.
- Sectors come from SEC industry codes, which are broad and sometimes old. A company without a code has no sector. The codes cannot tell AI infrastructure, space, electric vehicles, cybersecurity or fintech apart, so those five filters are lists of well-known companies in `src/domain/themes.ts`. A company missing from a list is still found by every other search.
- Trials are matched by lead sponsor. A study run by a partner, a university or an unlisted subsidiary is missed. The first reading of a trial is only a starting point. A later change of status, main completion date or results becomes a story.
- Market value is Finnhub's figure. It is shown as unavailable when it is missing, not in dollars or more than 14 days old.
- About 300 listings, Visa among them, have an exchange name that does not say what kind of share they are. Finnhub's stated type settles them. Common stock also needs an operating company with an SEC industry code, so empty "acquisition" shells and investment companies stay out. Anything still unclear is not screened, and a type you review in Settings always wins.
- Only common stock can become a setup. Foreign companies listed as depositary receipts or New York registry shares, such as TSMC and ASML, are shown but not screened.
- Alpaca quotes are polled once a minute, not streamed.
- Earnings dates come from Finnhub's calendar for the next 14 weeks. [Its page](https://finnhub.io/docs/api/earnings-calendar) lists the free plan as "1 month of historical earnings and new updates" (checked 2026-12-25). They are expected dates and can move. A date announced by the company replaces them.
- Other dates, such as drug decisions and investor days, are only known when an announcement states them or you add them. The calendar is not complete.
- Company links are read from the latest annual report of the 400 most relevant companies. A report names only some of its customers and suppliers, often leaves names out, and can be a year old. Short or everyday names are skipped, so some real links are missing, and a few wrong ones are possible. Each shows the sentence it came from.
- The [FDA committee calendar](https://www.fda.gov/advisory-committees/advisory-committee-calendar) is linked, not read automatically.
- EIA, Eli Lilly and Lockheed's investor site refused automated reading and are not used.

If a provider changes its free terms, pause it in Settings. The app never moves to a paid endpoint.
