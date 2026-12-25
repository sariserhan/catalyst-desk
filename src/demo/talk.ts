import { FUNDS } from "@/domain/market";
import { addDays, etDate } from "@/domain/time";
import type { CongressTrade } from "@/domain/trades";
import type { InsiderTotal } from "@/providers/sentisense";
import { GAUGES } from "@/domain/economy";
import type { Db } from "@/server/db";
import { companies, dailyBars, quotesAt, rng, SEED, sessions } from "./market";
/** Invented talk for one simulated day. The first companies have stories; 25 and 26 are loud for no known reason. */
const LOUD: Record<number, number> = { 0: 4.2, 2: 2.6, 25: 3.3, 26: 6.1, 27: 1.9 },
  PLACES = ["News", "Reddit", "X", "YouTube"];
const tone = (x: number) => (x > 8 ? "Bullish" : x < -8 ? "Bearish" : "Neutral");
export async function demoTalk(sql: Db, at: Date) {
  const day = sessions.findIndex((s) => s.date === etDate(at)),
    spike = sessions[day]?.date === "2026-09-16";
  if (day < 31) return;
  const daily = (i: number) => {
    const lean = Math.sin(i * 2.4) * 28;
    return sessions
      .slice(day - 29, day + 1)
      .map((_, k) => Math.round(lean + Math.sin((day - 29 + k) / 4 + i) * 18 + (rng(SEED + i * 977 + day - 29 + k)() - 0.5) * 30));
  };
  const list = companies.slice(0, 30).map((c) => {
    const r = rng(SEED + c.i * 131 + day),
      usual = 14 + ((c.i * 37) % 60),
      times = (spike ? (LOUD[c.i] ?? 1) : 1) * (0.85 + r() * 0.3),
      scores = daily(c.i),
      news = 25 + Math.round(r() * 35),
      reddit = Math.round((100 - news) * (0.3 + r() * 0.3)),
      x = Math.round((100 - news - reddit) * 0.75);
    return { c, usual, now: Math.round(usual * times), scores, shares: [news, reddit, x, 100 - news - reddit - x] };
  });
  const row = (source_id: string, symbol: string, mentions: number | null, prior: number | null, detail: object) => ({
    source_id,
    symbol,
    mentions,
    prior,
    detail,
  });
  const mean = (a: number[]) => Math.round(a.reduce((n, x) => n + x, 0) / a.length);
  const rows = list.flatMap(({ c, usual, now, scores, shares }) => [
    row("ape:all-stocks", c.symbol, Math.round(now * 0.6), Math.round(usual * 0.6), {}),
    ...(c.i % 3 === 2 && !LOUD[c.i]
      ? []
      : [
          row("sentisense", c.symbol, now, null, {
            asOf: etDate(at),
            usual,
            tone: tone(mean(scores.slice(-7))),
            scores,
            shares: shares.map((share, k) => ({ where: PLACES[k], share, tone: tone(scores.at(-1 - k)!) })),
            headlines: [{ title: `${c.name} is the talk of the forums today`, tone: scores.at(-1)! / 100 }],
          }),
        ]),
    ...(c.i % 4 === 0 ? [row("sentisense:movers", c.symbol, now * 6, null, { month: mean(scores), week: mean(scores.slice(-7)) })] : []),
    ...(LOUD[c.i]
      ? [
          row("sentisense:posts", c.symbol, null, null, {
            links: PLACES.flatMap((where, k) =>
              [1, 2, 3].map((n) => ({
                url: `https://sim.example/${where.toLowerCase()}/${c.symbol}/${n}`,
                where,
                by: k % 3 === 0 ? "Simulated Daily" : null,
                at: new Date(+at - (n * 47 + k * 13) * 60_000).toISOString(),
                tone: ["positive", "neutral", "negative"][(n + k) % 3],
              })),
            ),
          }),
        ]
      : []),
  ]);
  const ago = (n: number) => etDate(new Date(+at - n * 86_400_000)),
    member = (i: number, side: "buy" | "sell", n: number): CongressTrade => ({
      symbol: companies[i]!.symbol,
      who: ["Pat Example", "Sam Sample"][n % 2]!,
      seat: ["House, Party A, ZZ", "Senate, Party B, ZZ"][n % 2]!,
      owner: n % 3 ? null : "Spouse",
      side,
      low: 1001,
      high: 15000,
      traded: ago(n + 20),
      told: ago(n),
    }),
    total = (i: number, value: number, people: number, runs: boolean): InsiderTotal => ({
      symbol: companies[i]!.symbol,
      people,
      trades: people + 1,
      value,
      last: ago(3),
      who: runs ? "Robin Placeholder" : "Example Partners LP",
      title: runs ? "Chief Financial Officer" : "10% Owner",
      runs,
    });
  rows.push(
    row("sentisense:owners", companies[0]!.symbol, null, null, {
      insiders: (["buy", "tax", "sell"] as const).map((act, k) => ({
        who: "Robin Placeholder",
        title: "Chief Financial Officer",
        act,
        shares: 4000 - k * 900,
        price: 100,
        value: (4000 - k * 900) * 100,
        planned: act === "sell",
        on: ago(4 + k),
        told: ago(2 + k),
      })),
      congress: [member(0, "buy", 3)],
    }),
  );
  await sql`insert into desk.sources (id, connector, name, tier) values ('sentisense:owners', 'sim', 'Insider trades (simulated)', 'aggregate'), ('ape:all-stocks', 'sim', 'Reddit counts (simulated)', 'aggregate'), ('sentisense', 'sim', 'Talk (simulated)', 'aggregate'), ('sentisense:movers', 'sim', 'Mood changes (simulated)', 'aggregate'), ('sentisense:posts', 'sim', 'Post links (simulated)', 'aggregate') on conflict do nothing`;
  await sql`insert into desk.attention (source_id, issuer_id, at, mentions, prior_mentions, detail) select x.source_id, i.issuer_id, ${at}, x.mentions, x.prior, x.detail
    from jsonb_to_recordset(${sql.json(rows as never)}) as x(source_id text, symbol text, mentions int, prior int, detail jsonb) join desk.instruments i on i.symbol = x.symbol and i.valid_to is null on conflict do nothing`;
  const wave = (k: number) => Math.round(52 + Math.sin(k / 5) * 22 + (rng(SEED + k)() - 0.5) * 10),
    mood = {
      at: at.toISOString(),
      score: wave(day),
      change: wave(day) - wave(day - 5),
      history: sessions.slice(day - 29, day + 1).map((s, k) => ({ date: s.date, score: wave(day - 29 + k) })),
      sectors: [...new Set(companies.map((c) => c.sector))]
        .map((name, k) => ({ name, score: wave(day + k * 3), change: wave(day + k * 3) - wave(day + k * 3 - 5) }))
        .sort((a, b) => b.score - a.score),
    },
    stories = {
      at: at.toISOString(),
      list: [26, 0, 2, 25].map((i, k) => ({
        title: `${companies[i]!.name} draws a crowd as traders trade theories`,
        symbols: [companies[i]!.symbol],
        tone: [0.6, 0.4, -0.5, 0][k]!,
        size: 5 - k,
        kind: ["Product", "Contract", "Court or law", null][k]!,
        at: new Date(+at - (k + 1) * 3_600_000).toISOString(),
      })),
    };
  // The same simulated prices the charts use. Funds the simulation does not trade get a small invented move.
  const old = new Map(dailyBars(sessions[day - 1]!.date, sessions[day - 1]!.closeAt).map((b) => [b.symbol, b.close])),
    live = quotesAt(at).map((q) => ({ symbol: q.symbol, price: Math.round(q.last! * 100) / 100, change: q.last! / (old.get(q.symbol) ?? q.last!) - 1 })),
    traded = new Set(live.map((x) => x.symbol)),
    prices = [
      ...live,
      ...FUNDS.flatMap((f, k) => {
        const r = rng(SEED + day * 41 + k);
        return traded.has(f.symbol) ? [] : [{ symbol: f.symbol, price: Math.round((40 + r() * 300) * 100) / 100, change: (r() - 0.48) * 0.03 }];
      }),
    ],
    months = Array.from({ length: 30 }, (_, k) => new Date(Date.UTC(2026, 7 - k, 1)).toISOString().slice(0, 7)),
    posts = (place: string) =>
      Array.from({ length: 14 }, (_, k) => {
        const c = companies[[26, 0, 25, 2, 26, 7, 12][k % 7]!]!;
        return {
          url: `https://sim.example/${place}/${k + 1}`,
          by: place === "x" ? null : `Simulated ${["Weekly", "Notes", "Channel"][k % 3]}`,
          at: new Date(+at - (k + 1) * 11 * 60_000).toISOString(),
          tone: ["positive", "neutral", "negative"][k % 3]!,
          symbols: k % 4 ? [c.symbol] : [c.symbol, companies[(c.i + 9) % 40]!.symbol],
          topics: k % 2 ? [] : ["Simulated topic"],
        };
      }),
    bet = (symbol: string, name: string, k: number) => ({
      symbol,
      name,
      move: 0.02 + ((k * 7) % 11) / 100,
      falls: [0.3, 0.9, 2.4][k % 3]!,
      unusual: k % 4,
      nerves: (k * 23) % 100,
    }),
    flow = (i: number, value: number) => ({
      symbol: companies[i]!.symbol,
      name: companies[i]!.name,
      shares: Math.round(value / 100),
      value,
      fresh: value > 0 ? 40 + i : 0,
      hedge: -Math.round(value / 900),
    });
  for (const [key, value] of Object.entries({
    ...(live.length ? { "market:now": { day: etDate(at), list: prices } } : {}),
    "market:summary": {
      headline: "Simulated shares drifted higher in quiet trading, with small companies ahead of large ones.",
      at: at.toISOString(),
      parts: [
        { title: "Market Overview", lines: ["Most simulated industries rose a little. Nothing here describes a real market."] },
        { title: "What It Means", lines: ["The tone was calm. Few buyers were in a hurry, and few sellers either."] },
        { title: "The Week Ahead", lines: ["Tuesday: a simulated report on prices.", "Thursday: a simulated speech by the central bank."] },
      ],
      sources: [{ url: "https://sim.example/summary", host: "sim.example" }],
    },
    "market:options": {
      day: etDate(at),
      falls: 0.62,
      nerves: 24,
      stocks: [26, 0, 2, 25, 7, 12, 30, 41].map((i, k) => bet(companies[i]!.symbol, companies[i]!.name, k)),
      funds: FUNDS.slice(0, 6).map((f, k) => bet(f.symbol, f.name, k + 3)),
    },
    "market:products": ["Pocket Drone", "Quiet Kettle", "Solar Tent", "Paper Phone", "Night Lamp", "Trail Bike", "Tiny Printer"].map((name, k) => ({
      name,
      symbol: k % 3 === 2 ? null : companies[k * 5]!.symbol,
      mentions: 900 - k * 90,
      growth: 0.62 - k * 0.17,
      tone: tone([20, 0, -20][k % 3]!),
    })),
    "market:flows": {
      quarter: "2026-06-30",
      into: [3, 9, 14, 0, 21].map((i, k) => flow(i, 9e9 - k * 1.4e9)),
      out: [5, 11, 2].map((i, k) => flow(i, -6e9 + k * 1.1e9)),
    },
    "economy:rates": sessions.slice(day - 30, day).map((s, k) => {
      const ten = 4.2 + Math.sin((day + k) / 9) * 0.25;
      return { date: s.date, short: 4.1, two: Math.round((ten - 0.2) * 100) / 100, ten: Math.round(ten * 100) / 100 };
    }),
    "economy:prices": months.map((month, k) => ({ month, value: Math.round((330 - k * 0.75 + Math.sin(k / 3)) * 1000) / 1000 })),
    "economy:jobless": months.map((month, k) => ({ month, value: Math.round((4.1 + Math.sin(k / 4) * 0.3) * 10) / 10 })),
    "economy:real": sessions.slice(day - 30, day).map((s, k) => ({ date: s.date, ten: Math.round((1.9 + Math.sin((day + k) / 9) * 0.2) * 100) / 100 })),
    "economy:core": months.map((month, k) => ({ month, value: 330 - k * 0.8 })),
    "economy:factory": months.map((month, k) => ({ month, value: 150 - k * 0.3 })),
    "economy:jobs": months.map((month, k) => ({ month, value: 159_000 - k * 120 })),
    "economy:pay": months.map((month, k) => ({ month, value: 37 - k * 0.11 })),
    "economy:openings": months.map((month, k) => ({ month, value: 7400 + k * 60 })),
    "economy:temps": months.map((month, k) => ({ month, value: 2500 + k * 2 })),
    "economy:hours": months.map((month, k) => ({ month, value: 41.5 - (k % 12) * 0.01 })),
    "economy:policy": sessions
      .slice(Math.max(0, day - 140), day)
      .toReversed()
      .map((s, k) => ({ date: s.date, rate: k > 60 ? 4.33 : 4.08, low: k > 60 ? 4.25 : 4, high: k > 60 ? 4.5 : 4.25 })),
    "economy:holdings": Array.from({ length: 20 }, (_, k) => ({ date: addDays(etDate(at), -2 - k * 7), value: 6200 + k * 4 })),
    "economy:parked": sessions
      .slice(day - 30, day)
      .toReversed()
      .map((s, k) => ({ date: s.date, value: 3 + (k % 5) })),
    "economy:cash": sessions
      .slice(day - 30, day)
      .toReversed()
      .map((s, k) => ({ date: s.date, value: 820 - k * 6 })),
    "economy:funds": {
      days: sessions.slice(day - 40, day).map((s) => s.date),
      close: Object.fromEntries(
        GAUGES.map((g, n) => [g, sessions.slice(day - 40, day).map((_, k) => Math.round((100 + k * (0.1 - (n % 4) * 0.06) + Math.sin(k + n)) * 100) / 100)]),
      ),
    },
    "market:stocks": companies.slice(0, 70).map((c, k) => {
      const p = live.find((x) => x.symbol === c.symbol),
        price = p?.price ?? Math.round(c.price * 100) / 100,
        scores = daily(c.i);
      return {
        symbol: c.symbol,
        price,
        change: p?.change ?? null,
        cap: Math.round(9e11 / (k + 1)),
        volume: Math.round(c.vol),
        low: ((k * 13) % 90) / 100,
        week: k % 17 === 16 ? null : mean(scores.slice(-7)),
        month: k % 17 === 16 ? null : mean(scores),
        thin: k % 9 === 8,
        grade: k % 17 === 16 ? null : "ABCDF"[k % 5]!,
        points: k % 17 === 16 ? null : 95 - (k % 5) * 18,
        talk: 0.03 / (k + 1),
        trend: Array.from({ length: 21 }, (_, n) => Math.round(price * (1 + Math.sin(n / 4 + k) * 0.05 + (n - 20) * 0.002 * ((k % 3) - 1)) * 100) / 100),
      };
    }),
    "market:etfs": FUNDS.map((f, k) => ({
      symbol: f.symbol,
      name: `${f.name} Fund (simulated)`,
      issuer: ["Example Funds", "Sample Trust"][k % 2]!,
      kind: ["GLD", "SLV", "USO", "UUP"].includes(f.symbol) ? "Commodity" : "Equity",
      follows: "A simulated list",
      price: prices.find((x) => x.symbol === f.symbol)?.price ?? 100,
      change: prices.find((x) => x.symbol === f.symbol)?.change ?? 0,
      size: Math.round(6e11 / (k + 1)),
      fee: 0.0003 + (k % 5) * 0.001,
      upside: k % 6 === 5 ? null : 0.08 + (k % 7) / 100,
      score: k % 6 === 5 ? null : ((k * 11) % 40) - 14,
      covered: 0.9 + (k % 10) / 100,
      volume: 4e7 / (k + 1),
      holdings: 30 + k * 11,
    })),
    "results:sentisense": sessions
      .slice(day - 7, day + 1)
      .toReversed()
      .flatMap((s, k) =>
        [k * 2 + 4, k * 2 + 5].map((i, n) => ({
          symbol: companies[i]!.symbol,
          name: companies[i]!.name,
          date: s.date,
          when: n ? ("before" as const) : ("after" as const),
          quarter: "Q2 2026",
          expected: 1 + i / 10,
          actual: Math.round((1 + i / 10) * [1.08, 0.91, 1.02, 1][(k + n) % 4]! * 100) / 100,
        })),
      ),
    "economy:fed": { week: addDays(etDate(at), -3), value: -0.21, mentions: 410 },
    "feed:x": posts("x"),
    "feed:reddit": posts("reddit"),
    "feed:substack": posts("substack"),
    "feed:youtube": posts("youtube"),
    "talk:mood": mood,
    "talk:stories": stories,
    "trades:insiders": { buys: [total(26, 4.2e6, 1, false), total(0, 6.1e5, 2, true)], sells: [total(3, 2.4e7, 3, true)] },
    "trades:together": [{ symbol: companies[0]!.symbol, people: 4, value: 6.1e5, first: ago(12), last: ago(3) }],
    "trades:congress": [member(0, "buy", 3), member(25, "sell", 4), member(2, "sell", 6)],
  }))
    await sql`insert into desk.settings values (${key}, ${sql.json(value as never)}, ${at}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
}
