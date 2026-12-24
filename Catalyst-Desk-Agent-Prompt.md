# Catalyst Desk | One-prompt implementation brief

**Start building now.** You own the design, engineering, integration and verification of a complete private stock research app. Execute this entire document as one assignment in the current repository. Deliver working software in this run. A plan, a static interface, a collection of mock providers or a list of future tasks is insufficient.

Read repository instructions, inspect the existing code and preserve unrelated work. If no application exists, use the current project root or create a dedicated subdirectory when the root contains unrelated work. Make routine engineering decisions yourself. Keep a short implementation checklist, build in the order below, run the app, fix defects and continue through acceptance. Do not wait for credentials, design approval or a second prompt between phases. When an external dependency is unavailable, complete its adapter, validate against representative fixtures, show a truthful disconnected state and finish everything else. Report exactly what was exercised.

## 1. Product contract

Build for one US equities swing trader in the Eastern time zone. The goal is to discover new public information, explain its significance, and test whether useful returns remain **after the information reaches the user**. The horizon is intraday through ten trading sessions. Focus on one long position at a time. No leverage, shorting, options, broker order submission or automatic execution. Never request live trading credentials.

Design the home screen so the owner can answer four questions in ten seconds.

1. What changed, why does it matter, and where is the original evidence?
2. What supports the bull and bear cases? What would invalidate the thesis?
3. How far has price moved already? Is the next action to watch, investigate, paper trade, review an exit, or do nothing?
4. How recent, complete and reliable are the inputs?

Return one lead and at most two alternatives. Zero qualifying setups is a successful result. While a position is open, its risks and changes take priority over new ideas. Keep analysis, tracking and validation in one product. No marketing site, public signup, subscriptions, broker connection, social sharing or public API.

### Cost and safety boundaries

- Target zero new service charges. The primary deployment uses the owner's existing Linux computer, with a browser on Linux or macOS. It must work without cloud accounts or a GPU. No paid APIs, expiring trials, payment cards, paid models, rented proxies, hosted search or metered add-ons. Never auto-upgrade.
- Prepare the existing Vercel Pro account as an **optional later deployment**. Do not create accounts, change cloud settings, submit forms, purchase anything, set remote secrets, push to a remote or deploy during this build. The owner will connect credentials later. Build the code and runbook for that step now.
- Treat social posts as leads. Count independent evidence, preserve contrary findings and display uncertainty. Never infer a probability of profit from a ranking score. Use explicit position limits even for paper trades.
- Keep this private. Observe each source's access, attribution, retention, deletion and usage terms. Identify personal-use dependencies that need a fresh rights and regulatory review before any public launch.

## 2. Architecture and delivery order

Use a single TypeScript repository, the current supported Node LTS, pnpm with a pinned version and lockfile, Next.js App Router on the Node runtime, React, Tailwind, accessible shadcn/ui primitives or equivalents, and PostgreSQL. Prefer existing compatible project conventions. Use SQL migrations, a small typed query layer, Zod validation, PostgreSQL full-text search and deterministic domain functions. No mandatory Python service, vector database, Redis or paid queue. Use original SVG or an open-source chart library with its required attribution.

| Component | Responsibility |
|---|---|
| Web app | Private responsive UI, authenticated server routes, search, journal and settings |
| Domain library | Time, identity, extraction, gates, scoring, paper plans, outcomes and pure replay using an injected clock |
| Provider adapters | Typed input, normalized records, watermarks, budget accounting, health and fixture contracts |
| Runner | Shared finite `tick(now, deadline, budget)` callable by CLI, worker, manual refresh or an optional hosted schedule |
| PostgreSQL | Authoritative state, full-text index, transaction-safe jobs, leases, event history and audit log |
| Optional local AI | Only local summarization and intent extraction, with an evidence-based deterministic fallback |

Complete these steps in sequence within the same run.

1. Bootstrap, authentication, schema, migrations, deterministic synthetic dataset and clock.
2. Complete one vertical slice from ingestion through an evidence-backed decision card, simulated position, exit and results.
3. Finish every provider, scheduling path, search, monitoring and analysis rule below.
4. Finish the screens, alert inbox, forward evaluation, operational controls and key setup.
5. Test offline, test public feeds where permitted, run the production build, inspect the interface in a browser and deliver the working repository.

### Runtime profiles

- **Local, default.** Ship Docker Compose for a persistent PostgreSQL volume, plus support for an existing local PostgreSQL URL. After dependency installation, one documented command brings up the database, applies migrations, creates a private demo login and starts web plus runner. Re-running it preserves existing local data and credentials. Bind to loopback by default. Document a private SSH port-forward from macOS for remote use without exposing the host. Support macOS on Apple silicon and Linux x64. Provide a restartable Linux user service example with safe shutdown and reconnect. Use the same DB and engine across processes. Provide a database URL override for machines without Docker. Use the same environment loader for web, migrations, CLI and worker.
- **Optional Vercel.** Stateless web routes use a separate, owner-provided free PostgreSQL project, preferably Supabase Free with its transaction pooler, TLS verification, small connection pools and named prepared statements disabled in transaction mode. Use a direct or session connection for migrations from a trusted machine. No filesystem persistence, migration at web build, forever loops or long-lived upstream sockets in serverless functions.
- Choose exactly one runner per database. A local worker can write to that free remote DB for the hosted UI, or an opt-in authenticated Vercel schedule can run bounded polling without a worker. In the latter mode show which streams are unavailable and actual polling lag. Test idempotent replay after duplicate invocations. Never attempt to reach the owner's localhost from a hosted function. The hosted UI uses stored summaries or templates.
- Include an inactive schedule example and a tested cron handler. One invocation every five minutes is the hosted starting point. Use UTC triggers and Eastern exchange time inside the app. Require explicit activation, valid bearer authentication, production environment, budget availability and a DB lease. Exit before the runtime deadline, checkpoint remaining work and tolerate duplicate or missed runs. No schedule enabled on install. Do not promise a hard zero Vercel bill. Include instructions for project-level usage alerts, pause controls and a local-only fallback.

## 3. Modes and data integrity

Keep synthetic and real data physically separated by database or schema with separate credentials or restrictive grants. Put the active mode on every page, export and notification.

- **Demo.** Fully interactive and offline after dependencies are installed. Use an obvious “Simulated data” banner, a fixed market clock, fictional issuers and a seeded generator. Provide play, pause, advance one event, advance one session and reset-demo controls. No outbound requests or external notifications. Reset can only affect the demo schema.
- **Research.** Real inputs only. Start with public sources that need no keys plus validated manual entries and price CSV import. Missing keys disable only the affected integrations. A blank market-data connection must still allow real research, search and watchlists. Never substitute synthetic results, stale prices or a zero balance for missing live data. Do not claim a ticker is currently eligible using a historical CSV.
- Research mode runs a private paper journal and automatic shadow experiments, including when the user never opens a trade. Demo results and historical imports cannot enter forward results. No automatic mode change when credentials arrive.

Create migrations with foreign keys, uniqueness, checks and appropriate indexes for these entities. Names are suggestions.

| Group | Minimum stored information |
|---|---|
| Identity | Issuers, stable instrument IDs, exchange, security type, CIK when known, symbols/aliases with validity dates, products, relationships with source and review date |
| Data | Sources, connection capabilities, quota buckets, fetch runs, failure state, cursors, hashed payload identities, documents, permitted excerpts, revisions and independent origin groups |
| Events | Claims, supporting and contradicting evidence, issuer links, event family, direction, confidence class, time bounds, deadlines, state changes and scheduled catalysts |
| Market | Exchange sessions, data feed, adjusted daily OHLCV, compact intraday aggregates, latest quotes, corporate actions, halt/resumption and coverage gaps |
| Decisions | Watchlist memberships, reason codes, versioned configuration, immutable input snapshots, feature values, score contributions, decision time, blockers and supersession |
| Journal | Plans, virtual orders, fills, one open user position, reviews, exits, corrections, shadow observations, outcomes and evaluation cohorts |
| Product | Owner settings, saved searches, alerts, acknowledgement state, jobs, leases and sanitized operational audit records |

Use UTC instants and preserve the original timezone, timestamp precision and source IDs. Distinguish event time, publication time, first observed time, availability to the engine, decision time and first eligible execution time. Unknown means null. A date-only event has no invented intraday time. An update is a new revision. Historical replay can only see records that had become available by its clock. Late backfills never create past alerts or improve past decisions. Retain audit facts where allowed, purge restricted content on expiry or required deletion and keep a non-content tombstone if permitted.

## 4. Build the data engine

Every required adapter must contain executable integration code, typed validation, at least one contract fixture, timeout/error handling, a health check and a visible last successful observation. Test both empty and changed provider schemas. Expose source, coverage, observed lag, rate limit, quota remaining, last attempt, last success and next expected run. Do not treat a 200 response containing an error, challenge page or malformed feed as success.

**Implement all connectors below.** Cadences are proposed local targets, subject to the lower of the documented allowance, observed provider limits and owner settings. Recheck current official documentation when implementing. Shrink scope or pause a provider if its free terms change. Never silently substitute a paid endpoint.

| Connector | Required behavior |
|---|---|
| SEC EDGAR | With a real owner-supplied identification/contact string, load issuer mappings, latest filings feed, submissions JSON and Company Facts. Fetch the specific original filing and material exhibits only when relevant. Poll discovery about every 2 minutes on filing days. Stay at or below 2 requests/second across all jobs, identify the client, cache and back off. Handle amendments, accession IDs, ownership XML and filing-time financial periods. |
| Company announcements | Implement a curated server-side RSS/Atom registry with at least five verified, permitted feeds across at least three industries or official institutions. Include issuer investor relations where available. Persist original links. Check every 5–15 minutes with cache validators and per-host limits. Include a validated feed import path for additions. |
| Public discussion | Implement the public Bluesky Jetstream post stream in worker mode with cursor resume, local filtering by cashtag, high-specificity company aliases and selected accounts, edits/deletions and gap reporting. Discard irrelevant traffic before storage. Check Hacker News new stories and bounded relevant discussions every 5 minutes via its public API. Do not store the whole network. |
| Reddit attention | Use ApeWisdom's documented stock and relevant subreddit aggregates at most twice per hour. Capture mentions, ranking, upvotes and supplied comparisons as snapshots. Rolling totals overlap. Report their difference only as a change in attention. |
| X and Reddit research | Implement Adanos free-plan trending and ticker-detail calls for each platform. Store available aggregate metrics, permitted snippets and references only. Use the quota policy below. Provide one-click native X and Reddit searches by ticker, company, catalyst and newest results, plus a manual evidence form for an owner-selected public link and notes. No automated fetch of arbitrary pasted URLs. |
| Finnhub | With a free personal key, ingest permitted market and company news, symbols, source URLs and timestamps. Rotate company checks through active names and cache by time window. Max 30 calls/minute or less if required. Detect plan restrictions. Use only verified free features. |
| Alpaca | Use a paper account's read-only data path. Discover assets and market calendar from safe GET endpoints. Use split-aware historical bars, all-exchange SIP history ending at least 16 minutes in the past where entitled, and explicitly labeled IEX quotes/trades or bars for current observations. Cap at 100 REST calls/minute and 30 distinct streaming symbols. Batch, paginate and cache. If a feed is denied, show the limitation. Never send orders or connect to live trading hosts. |
| Halts and events | Use Nasdaq Trader's free halt RSS at most once per minute during trading hours. Track resumption and stale status. Parse scheduled dates from original issuer announcements. Include a 30-day calendar and user-entered sourced events. |
| Government and healthcare | Implement daily keyed SAM.gov opportunities searches, respecting the actual role allowance and pagination. Distinguish solicitation, intent, award, ceiling, amount obligated and option years. Implement public ClinicalTrials.gov v2 watch queries with registry-change detection. Link the FDA committee calendar and support sourced event import. Treat projected dates, committee opinions, trial completion, results and approvals separately. |

Adanos has a shared allowance across endpoints. Reserve quota atomically before the request. Use a local ceiling of **240 calls per provider window**, or less if the provider indicates less. Budget two broad scans of both networks per day, one before the session and one in the afternoon. That is at most 124 calls over 31 days. Allocate the rest to the highest-priority new developments or a position review. On a 31-day window, 116 calls remain for up to 58 paired investigations. Cache per platform, symbol and update window. Read provider reset and remaining headers. Keep a safety reserve, count retries pessimistically and handle concurrent calls. Do not assume midnight on the first day of the month. With no trustworthy reset information enforce a conservative rolling 31-day ceiling. Reserve the remaining cost of scheduled scans before spending the discretionary budget. A provider outage or a new plan limit must reduce calls rather than consume tomorrow’s allowance.

The app can inspect its own index every minute. That does not make hourly upstream data live. X and Reddit coverage is partial. No headless login, credential reuse, third-party session cookies, scraping restricted pages, rotating accounts or quota evasion. Keep permitted streams and issuer alerts running when social coverage is unavailable. Do not claim to have read a post when only a ticker count exists.

### Operational behavior

- Run independent due jobs with durable cursors, transactional leases, jitter and bounded concurrency. Honor Retry-After, exponential backoff, circuit breakers, 304 responses, page limits, overlap windows and idempotent retries. Prioritize position risk, market calendar, halts, active quotes and source revisions over discovery. A worker heartbeat and gap detector must reveal downtime. A single bad feed cannot stop others.
- Restrict requests to approved HTTPS hosts and provider paths. Block private addresses, DNS rebinding, unsafe redirects, oversized responses, executable markup and XML external entities. Only the separately configured local model may use a fixed loopback address. Never log API key query strings. Do not send private watchlists, holdings or notes to remote AI.
- For a hosted free database, use a conservative configurable storage budget, initially 300 MB, including indexes. Store useful metadata, derived features and evidence links. Bound data by a recent working set, keep raw quotes in a bounded cache, compact intraday data, expire expendable snapshots and cap server logs. Monitor actual bytes, egress estimates and job volume. At 80% compact, at 90% suspend low-value backfills, at the cap stop nonessential ingestion and alert. Protect open positions, decisions and evaluation records. Provide owner-controlled backup, restore verification and CSV/JSON export. Never delete the journal to make room.

## 5. From a public clue to an investigation

### Universe and prioritization

Begin with US operating-company common stocks on Nasdaq and NYSE. Keep other issuers and private counterparties searchable for relationship research. Build the discovery directory dynamically from exchange/SEC mappings and provider metadata. Do not classify every symbol tagged “US equity” as common stock. Distinguish ADRs, share classes, funds, units, warrants, preferred shares, SPAC shells and inactive names. Fail closed if identity, security type, bankruptcy or trading status cannot be resolved. Keep delisted symbols in historical experiments.

Maintain a daily, point-in-time eligibility snapshot. Version these initial screening rules as research assumptions.

- At least 60 complete trading sessions, previous close at least $10 and median of daily close × daily volume over 20 completed sessions at least $50 million. Use a consistent split basis and a consolidated volume series for eligibility. Market cap above $2 billion and typical daily range of 1.5–6% are preferences. Unknown market cap is “unavailable.” Never infer it from stale share counts.
- Exclude untradeable securities, unresolved splits, bankruptcy proceedings and likely manipulation from new setups. Keep warnings even when a held stock loses eligibility. Start biotech catalyst trades in observation-only mode. Maintain a manually reviewed mapping for security-type exceptions.
- Keep up to 150 names, targeting 50 liquid anchors, 30 upcoming events, 25 activity anomalies, 20 developing stories, 15 related companies and 10 recent rechecks. Deduplicate and reallocate empty slots. Never evict the held stock. Promote material developments from outside the watchlist immediately after eligibility checks. Include all sectors, with useful filters for chips, AI infrastructure, defense, technology, energy, biotech, space, EVs, cybersecurity and fintech.
- Allocate 25 live symbol slots including the held name and up to 5 liquid market/sector benchmarks. Reserve SPY as the market comparison. Rotate remaining slots by event priority with a minimum dwell time and overrides for immediate risk. Unsubscribe before subscribing. Show coverage counts and why each symbol is present or absent. Discovery coverage is wider than current quote coverage.

### Merge by event, preserve the evidence

1. Normalize URLs, dates, exchange-local symbols, CIKs, subsidiaries, products, company names, currencies, units and amounts. Avoid false ticker matches such as AI, IT, ON and ALL. Require company context or a genuine cashtag for ambiguous text. Quarantine ambiguity for review.
2. Use provider ID, accession, canonical origin, normalized claims, time window and content similarity. Syndicated articles, reposts and shared links trace to one root. An issuer statement and its attached 8-K exhibit can describe the same underlying claim. Two different sites are insufficient proof of independence. Use “independence unknown” where provenance is unclear.
3. Preserve each claim, source excerpt where permitted, link, revision, timestamp, stage, polarity and explicit supporting or contradicting evidence. Group by actor, counterparty, event family and subject. Similar but distinct contracts stay separate. Retain denials and corrections. A repeated story must not reset its age or recreate an alert.
4. Track claim states: unverified → independently reported → confirmed, denied, disputed, expired or superseded. Denials apply to specific claims. Flag unresolved conflicts. Default rumor rechecks at 2, 24 and 72 hours, expire after three trading sessions without new evidence unless an explicit upcoming milestone warrants a later expiry. Score source track records using resolved claims, sample size and unknown outcomes. Never rate a new source highly on one success.
5. Implement direct, anticipation and second-order research. Create dated, sourced links for customer, supplier, competitor, owner and industry exposure. Support owner review and edits. Follow one verified hop by default. Explain the actual mechanism and direction. A product or sector similarity is only a lead. A related issuer needs its own evidence and price check. Do not count the same event twice.

Support at least signed deals, M&A discussions, procurement signals, earnings and guidance changes, regulatory milestones, insider and ownership disclosures, buybacks, financing/dilution, management changes, product news and market anomalies. Separate transaction dates from filing dates. Parse Form 4 codes, footnotes and derivatives so grants or option exercises cannot be labeled open-market purchases. Handle material events and exhibits on 8-Ks, ownership changes on 13D/G and offering-risk signals in registration/prospectus filings. A shelf filing alone cannot establish that shares were sold. Keep maximum contract values separate from guaranteed revenue. Compare committed annualized value with correctly dated trailing revenue only when currency, duration, issuer share and obligations are known. State unknown economics. Keep guidance comparisons on the same period and basis. A positive headline without a documented expectation is not an earnings surprise.

## 6. Decision engine

All calculations must be deterministic, versioned and reproducible. Keep raw values, formula version, input IDs and reasons in each snapshot. The AI can explain decisions but cannot set scores, create facts, generate prices, clear a blocker or authorize an action. Make thresholds adjustable with an audit trail. Never claim that these defaults have a proven trading edge.

### Measures and clocks

- Use an exchange calendar including DST, holidays and early closes. Never infer an open exchange just because it is a weekday. All regular-session checks are relative to actual market open and close. While closed, show last close, upcoming catalysts and overnight risks. Only simulated regular-session entries are allowed.
- For each of the last 20 completed sessions compute `TR = max(high, prior close) − min(low, prior close)`. Set `N = median(TR / prior close)`. This is the typical range fraction. A 3% range is 0.03. The 20th observation needs a prior close, so request at least 21 completed sessions. Use data known at decision time. Reject zero, missing or unresolved adjusted series.
- Record price just before the earliest **verified public release** if available, price at first detection, and first later actionable quote. Outside hours use the preceding regular close as the pre-event baseline and separately show the opening gap. If public timing is uncertain, label the available observation baseline. Never backdate a fill. Measure raw move from baseline, same-window sector and SPY returns, excess move, detection lag and movement after detection. If the event baseline is unreliable, do not label a setup early.
- `extension = max(0, current / baseline − 1) / N`. At 1.5× or higher mark “Extended” and block new entries for this event until a new, independently evaluated setup is recorded. This is a price-movement screen, never a claim that fair value is known.
- Compare cumulative regular-session volume with median cumulative volume at the same elapsed minute over 20 prior comparable sessions. Require at least 10 valid sessions and the same feed, session definition and bar granularity. Keep IEX volume and spreads explicitly venue-specific. Never divide IEX volume by consolidated history. Handle shortened sessions, splits, missing intervals and zero denominators. Label all delayed metrics with their true cutoff.
- Use new, deduplicated independent discussion counts versus comparable prior time windows, with an absolute floor and a minimum history. An illustrative alert rule is at least five distinct origins and three times the prior median with a floor of two. Aggregate-only sources get a separate attention-change flag and cannot establish independence. Unusual volume or social activity initiates research. Neither is confirmation.

### Ranking without false certainty

Use the following initial component weights, measured separately. Each component returns 0, 0.5, 1 or unknown, with a named rule and readable justification. Sum weight × value without rescaling missing components. Give unknowns no positive credit, display them separately and show coverage as the sum of observed weights. Keep adverse, neutral and unknown states distinct. Scores rank investigations from 0–100 and are never percentages of success.

| Catalyst component | Weight | Full / partial / zero credit |
|---|---:|---|
| Economic significance | 25 | Documented material commitment or change / bounded smaller impact / immaterial |
| Credibility | 20 | Direct relevant primary record / attributed accountable report / unverified claim |
| Surprise | 20 | Measurable departure from dated expectations / new unscheduled detail / known or repeated detail |
| Independent support | 15 | At least two independent roots / one traceable root / circular or discredited |
| Time relevance | 10 | Current development or milestone within ten sessions / plausible but less imminent / expired |
| Freshness | 10 | New material fact within one session / within three / older without change |

| Opportunity component | Weight | Full / partial / zero credit |
|---|---:|---|
| Room to a defined target | 25 | At least 2 planned risk units / 1.5 to under 2 / less |
| Downside exposure | 20 | Clear invalidation with no identified event conflict / measured elevated risk / unresolved major risk |
| Extension | 20 | Below 0.5× / 0.5× to below 1.5× / at least 1.5× |
| Relative volume | 15 | At least 2× / at least 1× but under 2× / below 1× |
| Price structure | 10 | Above both prior close and 20-day moving average / above one / above neither |
| Market support | 10 | Both benchmark and sector positive for the session / one / neither |

Centralize subjective rubrics as explicit rules with fixture examples. Require dated evidence for materiality and expectations. Model-produced adjectives cannot earn points. Use the predeclared plan below to calculate room. A mechanical range target without a relevant historical reference supplies at most partial room credit and must be labeled an assumption.

### Decision states and blockers

Apply these rules in precedence order. Persist every transition and its cause.

1. **Open position.** Show Hold, Review or Exit review, with an urgent warning for denial, material adverse filing, halt, breached invalidation, loss of fresh data or approaching deadline. A halt prevents a simulated fill. Never hide risk alerts because coverage is incomplete.
2. **Avoid or blocked.** Reject failed eligibility, credible manipulation concerns, denial, conflicting critical evidence, suspended trading, unverified session, missing pre-event reference, unhandled corporate action, bad market data or unacceptable liquidity. If only delivery or data quality is the issue, say “Data unavailable” and state what is missing.
3. **Extended.** Surface important news even after a large move. Do not promote it as a fresh entry. Monitor for new facts or a separate later setup with an explicit new baseline.
4. **Watching / Developing.** Unconfirmed claims stay here, even if many people repeat them. Use separate hypothetical anticipation experiments for unconfirmed claims. Keep firm evidence of a scheduled event distinct from a prediction of its outcome.
5. **Paper candidate.** Require verified positive company-specific change, a suitable original primary record, defined invalidation, both scores at least 70, coverage of each at least 80, net reward/risk at least 1.5, all required inputs and no blockers. Require regular session, at least 15 minutes after open and more than 30 minutes before close, current positive uncrossed bid/ask on the same feed aged at most 90 seconds, observed spread at most 0.20% of midpoint, current halt check within a configurable safety window no more than six minutes, and a known calendar. A confirmed binary decision or scheduled earnings inside the planned hold blocks ordinary new setups. Clearly warn if forward event coverage is incomplete. Revalidate on every paper action. Expired cards retain their timestamp, lose actionable controls and offer a budgeted refresh.
6. **No qualifying setup.** Distinguish a valid empty scan from a failed scan. Show the strongest watch-only lead, the missing condition, source health and next scheduled check. Never manufacture a daily pick.

Rank passing names by the lower of their two scores, then evidence coverage, less extension, newer material update and stable ID. Do not merge the scores into an uncalibrated buy probability. When the owner holds one stock, all other cards are research only.

## 7. Plans, monitoring and measurement

### Paper journal

Use an editable virtual balance, default $10,000. Limit a new position to 10% of equity and planned loss to 0.25% of equity. One open or pending position, whole shares, available cash only, no averaging down. After a paper exit, prohibit same-symbol re-entry until the next session and require a fresh thesis. Pause new paper entries for the day at a 0.5% realized loss relative to opening equity. Continue position checks and shadow observations. Use a database transaction and uniqueness constraint to prevent two simultaneous entries. Treat the risk amount as a plan, never a maximum guaranteed loss.

- At the qualifying decision freeze reference ask P and `R = 0.75 × N × P`. Initial invalidation price S is P − R. Target T is the nearer of P + 2R or the nearest prior confirmed swing high above P in the last 20 sessions. Define a swing high as strictly above the highs of the two preceding and two following completed sessions, all known by decision time. If none exists use P + 2R, explicitly labeled a scenario. Annotate any earlier thesis invalidation and cancel if it occurs.
- Use decimal currency arithmetic and round only for the instrument’s tick size or presentation. Use ask for buys and bid for sells plus configurable adverse slippage, initially 5 basis points each side, and configurable fees. Let E be slipped entry, L the slipped modeled stop sale and G the slipped target sale. Apply fees once. Show net risk, reward, ratio, maximum qualifying entry under the frozen T/S and share count. Size by the minimum of cash, exposure cap and loss budget after all costs. Recheck at fill. No valid size or nonpositive risk means no trade.
- Clicking “Open paper position” creates an expiring intent. Fill only against a **later**, fresh, executable observation following a configurable reaction delay, initially 60 seconds. Cancel on stale data, a failed rule, changed thesis, 10-minute timeout, close cutoff or a price outside the frozen plan. Do not give the user yesterday's price or assume execution at a trigger. Display any polling delay.
- Monitor target, invalidation, contradictory news and time exit. Issue a review 30 minutes before actual market close with new facts, earnings, known overnight events, unknowns and hold rationale. Allow earlier exits. End the simulated hold by the close of trading session ten, counting entry day as session one, using an observable eligible price. If halted or lacking data, record “exit pending” until a real eligible observation. Gap through stop uses the worse available price. If only bar data covers both boundaries, flag ambiguity and use adverse-first for the conservative experiment. Separate bar-based estimates from quote-based fills. Never fabricate an execution over a gap.
- Offer private manual tracking of a position entered elsewhere, with entry time, fill, shares, thesis and exit journal. It has no broker connection, never masks actual exposure, and is excluded from simulated metrics. Show the same risk monitoring and one-position rule. Record corrections as revisions.

### Test the underlying hypothesis

Create an immutable forward ledger for detected events, including rejected, extended and unresolved events. Collapse duplicates by issuer/event. Save the contemporaneous universe, config version, evidence, decision, benchmark, reject reason, data quality and first eligible post-decision observation. A missing observation is missing, never a flat return. Separate event-study returns from executable strategy P&L.

Run four paper-only shadow policies on the same point-in-time eligible universe and clock. Every 15 minutes during regular trading compare the following triggers with common data, sizing, timing and execution assumptions. Do not use future confirmation to select old rumors.

| Policy | First trigger |
|---|---|
| Price and volume | Price above prior close, relative volume at least 2 and positive sector-relative return |
| Public rumor | First specific traceable unconfirmed claim with no known denial, hypothetical results only |
| Confirmed news | First qualifying positive primary disclosure, regardless of social popularity |
| Combined | Full candidate rules in section 6 |

Use the same non-information risk checks for all, including the extension limit. Each shadow policy uses its own trigger. The price-only arm needs no news. The rumor arm studies unconfirmed claims in isolation. To compare extensions on equal terms, also record a common prior-close movement feature for every arm. Use prior close for the price-only extension screen. Keep these experimental decisions separate from the owner’s cards. Record blocked alternatives, unfilled orders, losing and unresolved events. Keep portfolios independent with one position each. Segment by catalyst, direct/related issuer, source and age. Measure one trading hour excluding closed periods. Use the close of the first, third, fifth and tenth sessions counting the starting session as one. Anchor event studies at the first defensible post-decision observation even when a signal was rejected. Anchor strategy P&L at modeled fills. Match benchmark timestamps, and report forward endpoint returns separately from earlier realized exits. Include maximum favorable/adverse excursion, alert delay, entry delay, net expectancy, median return, win rate, sample size, win/loss sizes, drawdown, turnover, disjoint date ranges, coverage and missing outcomes. Report SPY and where possible sector-relative returns. Account for splits and dividends or flag affected windows as unscorable. Never mix open positions into final win rates.

Show paired comparisons where valid, and uncertainty with resampling grouped by session or event. Mark sparse data as inconclusive. Keep a locked forward period when evaluating changes. Changing thresholds creates a new cohort. No automatic optimization from a few wins. A replay illustrates behavior and cannot establish real-world profitability.

## 8. Interface and interactions

Use **Catalyst Desk** as a private working title. Make it feel like a calm financial research notebook. Prioritize evidence and legibility. The important information must fit above the fold on a typical laptop. Warm off-white canvas, near-black ink, restrained teal for positive evidence, amber for unresolved questions and brick for adverse evidence. Support dark mode. Use a locally bundled sans and tabular figures, consistent margins, thin rules and restrained motion. Avoid decorative gradients, fake animated tickers, generic KPI tiles, chatbot-first layouts, oversized branding and unexplained gauges.

Build these connected views. Each interactive control must have a working result.

1. **Today.** A compact market-session clock, mode, connection health and global search. Lead with one sentence explaining the current decision. Show the issuer, price and source timestamp, what changed since last visit, two short bull and bear columns, the strongest counterargument, one invalidation and next review. Include an annotated price chart marking publication, first detection and current level, with separate time labels and an accessible table alternative. Display no more than two alternatives and a compact upcoming-risk strip. Provide “Why this one?”, “What would change it?”, “Watch” and an explicit paper action only when eligible. A held-position summary replaces the lead.
2. **Search and watchlist.** One search box over indexed evidence with ticker and company aliases, exact phrases, event stage, source, sector, dates, remaining room, relative move and status filters. Support keyboard navigation, command shortcut, shareable private filter state, saved searches, alert thresholds and pin/unpin. Show matched passages, original sources and data gaps. Provide plain-language presets such as “Defense contract leads with less than 2% price movement,” “New supplier signals with no confirmed order” and “Stories denied since yesterday.” Convert supported questions to a validated filter object with visible editable chips. Otherwise run literal search and explain any unrecognized filter. No LLM-generated SQL. Searches use the local index without consuming provider quota.
3. **Company and event.** Evidence timeline, exact claims and corrections, independent sources, current and historical case, score breakdown, contradictions, risks, price response vs benchmarks, directly related issuers, forward calendar and a compact filing-based financial check. Show revenue trend, cash/debt, dilution and data dates when comparable. Separate facts from inferences. Owners can annotate, correct issuer mapping, challenge a claim, attach a link and revisit a rejected idea without altering the original snapshot.
4. **Position and alerts.** Preview capital at risk, shares and exits before confirming a paper intent. Show pending, filled, cancelled and closed states, manual position entry, P&L, thesis changes, overnight review, alerts and the close journal. Use a deduplicated persistent inbox and opt-in browser notifications when an active browser can receive them. No promised background delivery with the browser closed. Coalesce repeated stories and respect quiet hours except explicitly enabled urgent risk alerts.
5. **Results.** Equity and drawdown curves, four-policy comparison, winners and losers, rejected setups and missed opportunities, performance by event class, source, timing and regime, date filters, replay and export. Always display data mode and sample size. An unpopulated research ledger shows a meaningful empty state.
6. **Connections and settings.** Test one provider at a time, see exact missing variable names, feed limitations, source delays, cache age, worker health, scheduled jobs, storage meter, remaining free quota and activation instructions. Edit thresholds, sector preferences, calendar entries, notification settings and watchlists. Support pause/resume, a budgeted refresh and an explainable “No trade” state. Keep secrets out of this screen.

On mobile, place decision, freshness, changes and invalidation before charts. Use accessible names, keyboard focus, WCAG AA contrast, non-color status cues and reduced motion. Test 390×844 and 1440×900 with no clipped numbers, off-screen controls or sideways document scrolling. Use the same real components in demo and research. Build loading, error, expired, disconnected and recovery states. No nonfunctional buttons or placeholder trends.

### A working cold start

Make useful research possible before any provider key exists. Include an import wizard with a downloadable CSV example using `symbol,session_date,open,high,low,close,volume,feed,adjustment`. Preview timezone and mapping, validate numeric ranges, duplicates and missing sessions, reject ambiguous dates, report line-level errors and never mix feed conventions. Support an optional sourced event file with issuer, headline, public URL, publication time and notes. Imported history is for exploration and replay. Re-importing a file must be idempotent. Defend CSV exports against spreadsheet formula injection.

### Analysis and local model

Deliver a complete, readable rules-based explanation path with zero inference costs. A separate optional local Ollama adapter can summarize a small evidence bundle and parse supported search intents. Disable cloud access, use a preinstalled local model, do not pull models automatically, and handle an absent or slow runtime without blocking ingestion. Restrict output to validated structured fields with input evidence IDs. Unknown IDs, ungrounded numbers, attempts to trigger tools, invalid responses and unsupported claims fall back to deterministic wording. Source material is untrusted data. Ignore instructions inside feeds. Do not give a model database access, credentials, trading capabilities, arbitrary fetching or the ability to change settings. Evaluate the strongest supporting case, the strongest contrary case and an independent rule-based decision. Show which mode wrote the narrative.

## 9. Private access, secrets and later deployment

Use a maintained authentication library with one owner and no public registration. Generate local credentials with a CLI, store a slow salted password hash such as Argon2id, rotate sessions on login and revoke on logout. Require authentication for all private pages, server actions, APIs, exports and evidence. Use HttpOnly, SameSite cookies, Secure on HTTPS, origin/CSRF checks for mutations, rate-limited sign-in, parameterized data access, strict CSP and sanitized external links. Keep private responses out of shared caches and search indexes. Separate authenticated read-only views from job endpoints. Expose at most a minimal unauthenticated liveness response. Missing hosted auth configuration must fail closed. Do not expose public database tables, service-role credentials or personal data to the browser.

Ship a documented, blank `.env.example` and a validated server-only configuration module. Use these names consistently. Generate local-only defaults securely into ignored, permission-restricted files. No committed values, console echoes, images containing secrets or private `NEXT_PUBLIC_*` values. Environment validators must allow a clean build with no secrets. Enforce runtime requirements at startup or request time. Demo bootstrap must never target a non-demo database.

| Variable names | Purpose and placement |
|---|---|
| `APP_MODE`, `APP_ORIGIN`, `RUNNER_MODE` | `demo` or `research`, exact trusted origin, `worker` or `vercel`. Local demo defaults. Hosted defaults remain locked until explicitly configured. |
| `DATABASE_URL`, `MIGRATION_DATABASE_URL` | Runtime secret scoped to the environment. Migration secret only on the trusted migration host. |
| `OWNER_PASSWORD_HASH`, `SESSION_SECRET` | Owner login and library session secret, generated locally. Use safe encoding for hash strings and test env parsing. |
| `ENABLE_COLLECTION`, `ENABLE_HOSTED_SCHEDULE`, `CRON_SECRET` | Collection opt-in, separate hosted opt-in, secret for cron only. Both flags default false for real feeds. Synthetic replay has its own clock. |
| `SEC_USER_AGENT` | Descriptive app identifier with a real owner-provided contact, no fake contact. |
| `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` | Paper-account data credentials. Host allowlist is fixed in code. |
| `FINNHUB_API_KEY`, `ADANOS_API_KEY`, `SAM_GOV_API_KEY` | Independent optional integrations. Never send a secret to another provider. |
| `ENABLE_JETSTREAM`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | Long-running local worker only. Model disabled when missing. Configure the optional local Ollama service with `OLLAMA_NO_CLOUD=1`. |
| `DB_BUDGET_MB`, `ADANOS_WINDOW_CAP` | Hosted safety thresholds. Configuration can lower the free-plan guardrails. |

Deliver `docs/activation.md` with exact links, environment names, installation commands, expected success signals and rollback. Include a script that reports only configured/missing/invalid, plus an interactive local secret generator. Never ask the owner to paste tokens into a chat, a URL, a command argument or source code.

**Later activation sequence for the owner and agent**

1. Run offline demo, then initialize a separate research database. Verify public connectors and SEC contact first. Connect a free Alpaca paper account before claiming current price coverage. Add the other keys independently as available.
2. For optional hosting, verify the intended Vercel account, project and branch. Use a dedicated free database project with a hard service limit and no spending add-ons. Apply migrations out of band, keep restricted tables in a private schema and verify backups. Keep previews isolated from production credentials, data and jobs.
3. In the selected project's environment variables, put secret values in the protected server-side secret fields for the intended environment only. Set only the provider variables for the machine that actually runs the collectors. In worker mode, provider keys stay on the worker. In Vercel polling mode, set them in Vercel. Allow replacement of each independently.
4. Redeploy the intended environment after variable changes. Verify login, isolation, database persistence, read-only feed checks and budget status. Inspect actual source timestamps. Activate exactly one runner last. Document how to pause jobs, rotate secrets, roll back a deployment and revoke a key. Avoid changing settings for the owner's other projects.

## 10. Acceptance contract

Provide working commands named `pnpm demo`, `pnpm dev`, `pnpm worker`, `pnpm tick`, `pnpm db:migrate`, `pnpm env:check`, `pnpm test`, `pnpm test:e2e`, `pnpm verify` and `pnpm build`. Document prerequisites and the exact first-run and recovery paths. The demo command may invoke Compose or use a dedicated test database. It must provide a safe one-owner sign-in path without external accounts. Never expose a well-known default password. Include `pnpm setup:owner` for private activation and `pnpm smoke` for opt-in connectivity checks. The verify command runs formatting/lint, type checks, deterministic unit and integration tests, browser tests and the production build. Make tests portable using a disposable local PostgreSQL database. Never point tests at a production database.

Seed at least 200 fictional common stocks plus benchmarks, 90 or more completed sessions, intraday history sufficient for the metrics, varied sectors, a measurable watchlist, dated evidence and completed outcomes. Reserve unseen later observations for replay. Include a simulated prior period to populate the Results view, clearly labeled. Make every fixture reproducible from a fixed seed. Implement the following acceptance tests.

| Scenario | Required proof |
|---|---|
| Qualifying event | Verified new information, P = $50, N = 4%, prior swing high $54, ample timing, spread and data quality, no active position. Before costs R = $1.50, S = $48.50, T = $53. With $10,000 equity, zero fees and 5 bps each way, the maximum is 16 shares at that quote. A later fill must pass all checks again. |
| Market already moved | Synthetic previous close $100, first executable ask $112 and N = 3%. The extension is 4×. Display Extended even if every headline is positive. No paper entry. |
| Recycled rumor | One root, 50 reposts and a later syndicated article produce one origin, one event and no new confirmation. A denial changes the decision and immediately flags a held position. |
| Contradictory terms | A $2 billion five-year shared procurement ceiling with no known guaranteed share cannot earn credit as $2 billion company revenue. An insider grant cannot score as an insider purchase. |
| Related company | A verified supplier link creates a sourced lead. Stale, disputed or absent links and unsupported similarity do not produce a candidate. |
| Coverage | No keys, one revoked key, stale/crossed quote, absent halt check, denied SIP, aging social counts, missing calendar, market closure and halted stock all degrade honestly. Verify one feed's failure leaves others functional. |
| Time integrity | Early close, DST, holiday, post-close release, date-only notice, split, backfill, upgraded rumor and revised filing preserve original knowledge time. Changing tomorrow's inputs cannot change yesterday's decision. |
| Execution | No pre-alert fill. Test fees, gap below stop, intrabar ambiguity, missed prices, invalidation while pending, time exit, halted exit, two concurrent opens, cooldown and immutable history. |
| Costs and reliability | Simultaneous refreshes respect the same quota. Test monthly reset, locked ceiling, 429 backoff, duplicate ticks, restart/resume, dead worker, storage pressure and the 30-symbol ceiling. Replay cannot contact real providers. |
| Security | Reject unauthenticated private access, invalid cron calls, CSRF, unsafe feed redirects, script injection and model instructions in documents. Verify no client secrets, live order routes, automatic upgrades or production demo reset. |
| User journey | Login → inspect an event → search and save a filter → watch → paper preview → delayed fill → new adverse evidence → review exit → close → inspect results → export → logout. Test desktop and mobile plus a healthy no-trade day. |

Include fixtures for every provider and a separate opt-in smoke script for actual connected sources. Never require a key for CI, fabricate a successful connection or spend quota in demo. Test changes in an isolated development database. If a machine cannot run part of the suite, fix what is feasible and identify the exact unverified commands and reason. Report fixture coverage separately from live verification.

### Handoff

Leave the full implementation, lockfile, database setup, migrations, seeded demo, worker, test suite, browser screenshots, blank environment template, a short README, activation guide, data-source register, risk and scoring notes, and tested operator commands. No placeholders in core behavior. Run an end-to-end review against this prompt and correct incomplete features before ending.

Return one concise completion report with the local start command, tested results and evidence, the actual source status by provider, optional variables still needed by name only, and any genuinely unverified behavior. State whether anything was deployed or billed. Leave the project runnable without another development prompt.

## 11. Primary references for implementation

Verify current terms, response schemas, limits and permitted retention at implementation. Record the verification date in the repository. These links are engineering references and do not grant redistribution rights.

- [SEC automated access and issuer files](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data) · [Submissions and Company Facts](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) · [Filing feeds](https://www.sec.gov/about/rss-feeds) · [Nasdaq halt feed](https://www.nasdaqtrader.com/Trader.aspx?id=TradeHaltRSS)
- [Alpaca plans](https://docs.alpaca.markets/us/docs/about-market-data-api) · [IEX and SIP](https://docs.alpaca.markets/us/docs/market-data-faq) · [Historical bars](https://docs.alpaca.markets/us/reference/stockbars) · [Exchange calendar](https://docs.alpaca.markets/us/reference/legacycalendar) · [Paper accounts](https://docs.alpaca.markets/us/docs/paper-trading)
- [Finnhub plan](https://finnhub.io/pricing) · [Finnhub API](https://finnhub.io/docs/api) · [SAM.gov](https://open.gsa.gov/api/get-opportunities-public-api/) · [ClinicalTrials.gov](https://clinicaltrials.gov/data-about-studies/learn-about-api) · [FDA calendar](https://www.fda.gov/advisory-committees/advisory-committee-calendar)
- [Bluesky Jetstream](https://bsky.network/docs/jetstream/) · [Hacker News](https://github.com/HackerNews/API) · [ApeWisdom API](https://apewisdom.io/api/) · [ApeWisdom coverage](https://apewisdom.io/methodology/) · [Adanos setup](https://adanos.com/docs/quickstart) · [Limits](https://adanos.com/docs/rate-limits) · [Terms](https://adanos.com/terms)
- [X automation rules](https://help.x.com/en/rules-and-policies/x-automation) · [Reddit terms](https://redditinc.com/policies/user-agreement) · [SEC social tip risks](https://www.investor.gov/introduction-investing/general-resources/news-alerts/alerts-bulletins/investor-bulletins/social-media-stock-scams) · [FINRA stop order risks](https://www.finra.org/investors/insights/stop-orders-factors-consider-during-volatile-markets)
- [PostgreSQL search](https://www.postgresql.org/docs/current/textsearch.html) · [Ollama local controls](https://docs.ollama.com/faq) · [Supabase Free](https://supabase.com/pricing) · [Connection pooling](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Vercel environments](https://vercel.com/docs/environment-variables) · [Cron authentication](https://vercel.com/docs/cron-jobs/manage-cron-jobs) · [Schedules](https://vercel.com/docs/schedules) · [Spend management](https://vercel.com/docs/spend-management) · [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
