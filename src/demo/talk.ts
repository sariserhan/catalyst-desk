import { etDate } from "@/domain/time";
import type { CongressTrade } from "@/domain/trades";
import type { InsiderTotal } from "@/providers/sentisense";
import type { Db } from "@/server/db";
import { companies, rng, SEED, sessions } from "./market";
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
        at: new Date(+at - (k + 1) * 3_600_000).toISOString(),
      })),
    };
  for (const [key, value] of Object.entries({
    "talk:mood": mood,
    "talk:stories": stories,
    "trades:insiders": { buys: [total(26, 4.2e6, 1, false), total(0, 6.1e5, 2, true)], sells: [total(3, 2.4e7, 3, true)] },
    "trades:together": [{ symbol: companies[0]!.symbol, people: 4, value: 6.1e5, first: ago(12), last: ago(3) }],
    "trades:congress": [member(0, "buy", 3), member(25, "sell", 4), member(2, "sell", 6)],
  }))
    await sql`insert into desk.settings values (${key}, ${sql.json(value as never)}, ${at}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
}
