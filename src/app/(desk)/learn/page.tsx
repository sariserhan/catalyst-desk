import type { Metadata } from "next";
import Link from "next/link";
import { StageTag, StateTag, Section } from "@/components/ui";
import { STAGE, STATE } from "@/components/format";
export const metadata: Metadata = { title: "Learn" };
const WORDS: [string, string][] = [
  ["Stock, share", "A small piece of a company. Its price moves whenever people buy and sell it."],
  ["Ticker", "The short code for a stock, such as AAPL for Apple."],
  ["Catalyst", "News that could move a price: a big contract, a drug approval, a takeover, results better or worse than expected."],
  ["Insider", "Somebody who runs a company or owns at least a tenth of it. They must report every trade in its shares within two working days."],
  ["Mood", "Whether posts and articles sound hopeful or worried about a stock. It says how people feel, not what the price will do."],
  ["Bid and ask", "The ask is what you pay to buy right now. The bid is what you get if you sell right now. The gap between them is a hidden cost."],
  ["Open and close", "The first and last price of a trading day. US markets open 9:30 AM and close 4:00 PM Eastern time."],
  ["Session", "One trading day. Weekends and holidays do not count."],
  ["Volume", "How many shares changed hands. A price jump on high volume means many people agree with it."],
  ["SPY", "A fund that follows 500 large US companies. It stands for “the market”. If your stock rose 1% and SPY did too, the news did nothing special."],
  ["Sector", "The industry group, such as healthcare or defense. Stocks in one sector often move together."],
  ["Typical day's range", "How far the stock usually travels between its lowest and highest price in a day. Bigger means jumpier."],
  ["Get-out price (stop)", "The price where you accept the idea was wrong and sell, decided before you buy. It keeps a mistake small."],
  ["Target", "The price where you plan to take your profit."],
  ["Planned risk", "What you lose if the get-out price is hit. A sudden overnight drop can lose more."],
  ["Gap", "When a price jumps between one trade and the next, often overnight. You cannot sell in between."],
  ["Paper trade", "Practice with pretend money. This app only does paper trades."],
  ["Drawdown", "How far an account has fallen from its highest point. It shows how painful the bad stretches were."],
  ["SEC filing", "An official document companies must send to the US regulator. It is the most trustworthy source here."],
  ["Swing trade", "Holding a stock for a few days to a few weeks, rather than minutes or years."],
];
function Anatomy() {
  const one = (x: number, up: boolean) => {
    const c = up ? "var(--up)" : "var(--down)";
    return (
      <g stroke={c} strokeWidth="2.5">
        <line x1={x} x2={x} y1="20" y2="200" />
        <rect x={x - 22} y="65" width="44" height="90" rx="2" fill={up ? "var(--canvas)" : c} />
      </g>
    );
  };
  return (
    <svg
      viewBox="0 0 520 240"
      role="img"
      aria-label="A green candle that rose and a red candle that fell, with each part named"
      className="h-auto w-full max-w-xl"
    >
      {one(150, true)}
      {one(370, false)}
      <g fontSize="13" fill="var(--ink)">
        <text x="164" y="26">
          Highest price
        </text>
        <text x="164" y="204">
          Lowest price
        </text>
        <text x="118" y="70" textAnchor="end">
          Closed here
        </text>
        <text x="118" y="158" textAnchor="end">
          Opened here
        </text>
        <text x="402" y="70">
          Opened here
        </text>
        <text x="402" y="158">
          Closed here
        </text>
        <text x="150" y="230" textAnchor="middle" fontWeight="700">
          Price rose
        </text>
        <text x="370" y="230" textAnchor="middle" fontWeight="700">
          Price fell
        </text>
      </g>
    </svg>
  );
}
export default function Learn() {
  return (
    <div className="space-y-8">
      <div>
        <h1>New to trading? Start here</h1>
        <p className="mt-2 max-w-prose">
          This app reads company news all day, checks whether it is real and important, and shows you the few stories that might matter to a share price. You
          practise with pretend money. It cannot place a real order.
        </p>
      </div>
      <Section title="Five minutes a day">
        <ol className="grid max-w-prose list-decimal gap-x-12 gap-y-3 pl-5 xl:max-w-none xl:grid-flow-col xl:grid-cols-2 xl:grid-rows-3">
          <li>
            <Link className="link" href="/">
              Home
            </Link>{" "}
            shows the whole market at a glance. Look at the map: is most of it green or red? One stock rarely moves alone.
          </li>
          <li>
            Open{" "}
            <Link className="link" href="/today">
              Today
            </Link>{" "}
            and read the headline. On most days it says nothing qualifies. That is a good answer: waiting costs nothing.
          </li>
          <li>Read the box called “In plain words”. It tells you what the app thinks and what to do.</li>
          <li>Look at the chart. Did the price already jump on the news? If it did, you may be late.</li>
          <li>Read “What argues against it” before “What supports it”. Beginners usually skip that part.</li>
          <li>
            If a stock qualifies, try a paper trade, then follow it on the{" "}
            <Link className="link" href="/position">
              Position
            </Link>{" "}
            page. Write down why you bought. Later you will learn most from being wrong.
          </li>
        </ol>
      </Section>
      <Section title="How to read a candle" about="The daily chart draws one candle for each trading day. Every candle holds four prices.">
        <div className="grid items-center gap-8 md:grid-cols-2">
          <Anatomy />
          <ul className="max-w-prose list-disc space-y-2 pl-5">
            <li>A long thick part means buyers or sellers were clearly in charge that day.</li>
            <li>A tiny thick part means the day ended about where it began. Nobody won.</li>
            <li>A long thin line on top means the price went up and was pushed back down. Many people sold there.</li>
            <li>One candle means little. Look at several together: is each one higher than the last, lower, or going nowhere?</li>
            <li>A blue candle is only a guess about a day that has not happened. It has been right about up or down half the time, like a coin flip.</li>
          </ul>
        </div>
      </Section>
      <Section title="What the labels mean">
        <div className="grid gap-8 md:grid-cols-2">
          <div>
            <h3 className="mb-2">What the app decided</h3>
            <ul className="space-y-3 text-sm">
              {Object.entries(STATE).map(([k, v]) => (
                <li key={k}>
                  <StateTag state={k} />
                  <p className="mt-1">{v.plain}</p>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-2">How sure the news is</h3>
            <ul className="space-y-3 text-sm">
              {Object.entries(STAGE).map(([k, v]) => (
                <li key={k}>
                  <StageTag stage={k} />
                  <p className="mt-1">{`${v.plain[0]!.toUpperCase()}${v.plain.slice(1)}.`}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>
      <Section title="Rules that protect beginners">
        <ul className="max-w-prose list-disc gap-x-12 space-y-1.5 pl-5 xl:max-w-none xl:columns-2">
          <li>Decide where you will get out before you get in.</li>
          <li>Never risk money you need. Most people who trade often lose money.</li>
          <li>A high score is not a chance of profit. It only means the idea deserves a look.</li>
          <li>A price that already jumped is not a reason to hurry. It is a reason to be careful.</li>
          <li>
            Much talk is not good news. The{" "}
            <Link className="link" href="/talk">
              Talk
            </Link>{" "}
            page shows what the crowd is excited about and whether anybody has proof. No proof means leave it alone.
          </li>
          <li>
            Wait for at least 30 finished paper trades on the{" "}
            <Link className="link" href="/results">
              Results
            </Link>{" "}
            page before believing any pattern. Fewer can be pure luck.
          </li>
        </ul>
      </Section>
      <Section title="Words you will see" id="words">
        <dl className="grid gap-x-8 gap-y-4 text-sm md:grid-cols-2">
          {WORDS.map(([k, v]) => (
            <div key={k}>
              <dt className="font-medium">{k}</dt>
              <dd className="text-soft">{v}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  );
}
