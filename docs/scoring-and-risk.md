# Scoring and risk

Rules version 2026.1. These are starting assumptions, not a proven edge. Changing a threshold in Settings starts a new cohort and leaves past decisions as they were.

## Two scores

Each part earns 0, half or full credit by a fixed rule. An unknown earns nothing and is shown as unknown. Coverage is the share of weight that could be judged. Scores order what to look at. They are never a chance of profit.

| Catalyst              | Weight | Opportunity              | Weight |
| --------------------- | -----: | ------------------------ | -----: |
| Economic significance |     25 | Room to a defined target |     25 |
| Credibility           |     20 | Downside exposure        |     20 |
| Surprise              |     20 | Extension                |     20 |
| Independent support   |     15 | Relative volume          |     15 |
| Time relevance        |     10 | Price structure          |     10 |
| Freshness             |     10 | Market support           |     10 |

- Significance needs a committed amount, a duration and dated revenue. A shared or maximum contract value stays unknown.
- Surprise earns full credit only against a dated earlier range.
- Reposts and syndicated copies count as one source.
- Articles are classified by headline, so some real events with vague headlines are missed. A company named only in the text of an unrelated article is ignored.

## From score to state

A **paper candidate** needs a confirmed positive original record, both scores at 70 or more, both coverages at 80% or more, net reward to risk of 1.5 or more, and no blockers. Blockers include a denial, an adverse disclosure from the same company, a halt, an unresolved split, a stale or crossed quote, a spread over 0.20%, a halt check older than six minutes, a binary event inside the hold, and the first 15 or last 30 minutes of the session. At 1.5 typical days of movement the state is **Extended**. Rumors stay at **Watching**, however often they are repeated.

The typical day (N) is the median true range over 20 sessions, as a share of the prior close.

## What the local model may do

The optional local model writes a summary, the case for and against, and an explanation of the decision. The app decides everything else, before the model is asked:

- Only an original record can be confirmed. A post stays unverified even if it calls itself confirmed, and however many accounts repeat it.
- When an original record exists, the summary must use it and posts are left out.
- Notes are stored apart from evidence, scores and trades. No rule reads them.

The app numbers the stored sentences and the model picks a number, so it never writes a quotation. Text that looks like an instruction or trading advice is not shown to the model. The app then drops a sentence that:

- uses a figure, name or financial claim that is not in the source
- judges whether something is true, confirmed or credible
- repeats an unconfirmed claim without saying whose claim it is
- loses or adds a "not"
- gives advice or contradicts the decision

If the answer is malformed, late or has nothing left, the rules-based explanation is shown. A note is kept until its evidence changes: a new original record, a correction or a removal. Repeated posts do not count. If only the decision changes, the note stays and its explanation is hidden. The checks compare words, not meaning, so a misleading sentence could still pass. Read the quotation beside it.

## What the watchlist prefers

Among eligible stocks, the anchor list starts with those whose typical day is 1.5% to 6%, and moves known market values of $2 billion or less to the back. These are preferences. They never make a stock eligible, block one or change a score, and an unknown market value counts neither way.

## The range for the next five sessions

The event page shows daily prices for the past month, then how far the stock might move, never which way. It is not used by the scores, the gates or the paper plan.

- **Method.** The stock's typical daily move over its last 60 sessions, with recent sessions counting most, widened for each session ahead. It starts from the last completed close and reads neither the news nor today's quotes.
- **Confidence in the range.** On December 24, 2026 the method was fitted on the earlier half of about five months of prices for 1,202 eligible stocks, then checked on the later half. The 80% range held 84% of five-session moves and the 50% range held 52%. The page also counts how often it held for that stock. Those periods overlap, so they are fewer separate tests than they look.
- **Confidence in direction.** None. Over 12 separate weeks, moves of the past 1, 5, 20 and 40 sessions matched the direction of the next five 52%, 46%, 46% and 45% of the time. That is not distinguishable from chance.
- **The drawn guess.** The blue candles find the ten sessions in this stock's own history that look most like its last ten, and replay what followed from the latest close. On December 25, 2026 the method was checked on 1,369 stocks over eight separate weeks (10,924 guesses): it called up or down correctly 50.0% of the time, the same as a coin flip, and ended outside the 80% range 20% of the time. It never affects a score, a decision or a paper trade.
- **Limits.** Five months is one market mood. Earnings, trial results and buyout offers cause moves far outside any such range. The page says so when a known date falls inside the five sessions.

## The paper plan

- Risk per share is 0.75 × N × ask. The stop is that far below. The target is twice that above, or the nearest earlier swing high if closer.
- Size is the smallest of available cash, 10% of equity, and 0.25% of equity at planned risk, after slippage (5 basis points a side) and fees.
- One position at a time. No averaging down, no same-day re-entry, and no new entries after a 0.5% realized loss that day.
- A request fills only on a later price, at least 60 seconds on, after every rule passes again. It lapses after 10 minutes.
- A position ends by the close of the tenth session. Without a usable price the exit stays pending.

The planned loss is a plan, not a limit. Prices can gap past a stop, and [stop orders have their own risks](https://www.finra.org/investors/insights/stop-orders-factors-consider-during-volatile-markets).

## Measuring it

Every event is recorded, including rejected ones, and followed for one hour and to the close of sessions 1, 3, 5 and 10. Four paper policies (price and volume, public rumor, confirmed news, combined) run on the same clock and costs. Missing prices stay missing. Fewer than 30 closed trades is called inconclusive. Ranges come from resampling whole sessions or events. Demo and imported data never enter research results.

**Testing a rule change.** A new settings version is judged on the next 20 sessions, which nobody has seen. Until they end, plus three sessions for the last returns, everything measured since the start is sealed on the Results page. The comparison uses the ideas each version let through and their three-session return beyond SPY. Fewer than 30 ideas a side, or overlapping ranges, settle nothing. Opening the seal early is allowed, but that test no longer counts. Another rule change ends the test without a result. Exports still contain every row.

Events later found to be misread or duplicated are marked superseded and left out of the tables. Their records stay.

What can still mislead you: IEX quotes stand in for the national market, dated expectations are rarely available for free, the event calendar is incomplete, and a few good weeks prove nothing.

Social posts are leads only. See the SEC's page on [social media stock scams](https://www.investor.gov/introduction-investing/general-resources/news-alerts/alerts-bulletins/investor-bulletins/social-media-stock-scams).

## Dates and company links

- **Earnings inside the hold block a new trade.** The expected date from Finnhub counts, even before the company confirms it. "Downside exposure" earns full credit only when the company's next earnings date is known, because an empty calendar proves nothing. Other surprises, such as drug decisions, can still be missing.
- **Results due before the open** stop blocking that day once a confirmed report from the company has been seen.
- **News travels one step.** Confirmed news about a company's named customer or supplier creates an unverified lead for the company that depends on it. It can never be a paper candidate by itself. At most five companies are followed for each story. Insider filings, staff changes, buybacks and competitors are not followed.
- **Links from an annual report** count as verified because the company itself states them. The reading is automatic, so each link shows its sentence and can be marked wrong. Your mark is never overwritten.
