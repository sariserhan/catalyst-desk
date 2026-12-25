import { shortDay } from "@/components/format";
import { FUNDS, type Fund, type Summary, type Tile } from "@/domain/market";
import { etDate } from "@/domain/time";
import type { Economy } from "@/domain/economy";
import { mergeResults, reaction, type Judged, type Result } from "@/domain/results";
import type { Monthly, Now, Yields } from "@/providers/market";
import type { Basket, Bets, FedTone, Flows, InsiderTotal, MarketMood, Post, Product, Quoted, Together, TopStory } from "@/providers/sentisense";
import type { CongressTrade } from "@/domain/trades";
import { cached, type Db } from "./db";
import { LISTED, STORY, type Story } from "./talk";
const DAY = 86_400_000;
export interface Large {
  symbol: string;
  name: string;
  sector: string | null;
  cap: number;
}
/** The most valuable companies, one share class each. */
export const largest = (sql: Db, n: number) =>
  cached<Large[]>(
    sql,
    `largest:${n}`,
    () => sql`select i.symbol, c.name, c.sector, c.market_cap::float cap from desk.issuers c join lateral (${LISTED(sql, sql`c.id`)}) i on true
      where c.market_cap > 0 and c.kind <> 'fund' order by c.market_cap desc, i.symbol limit ${n}`,
  );
/** Every symbol whose price the market pages show: the map first, then the two tables. Only listings this app knows, because one wrong name can fail a whole request. */
export async function shown(sql: Db): Promise<string[]> {
  const map = (await largest(sql, 100)).map((x) => x.symbol),
    rows = await cached<{ symbol: string }[]>(
      sql,
      "shown",
      () => sql`select distinct i.symbol from desk.settings s, jsonb_array_elements(s.value) x, desk.instruments i
        where s.key in ('market:stocks','market:etfs') and i.symbol = x->>'symbol' and i.valid_to is null order by 1`,
    );
  return [...new Set([...map, ...rows.map((r) => r.symbol)])];
}
interface Kept {
  "market:stocks": Quoted[];
  "market:etfs": Basket[];
  "results:sentisense": Result[];
  "results:finnhub": Result[];
  "economy:real": NonNullable<Economy["real"]>;
  "economy:core": Monthly[];
  "economy:factory": Monthly[];
  "economy:jobs": Monthly[];
  "economy:pay": Monthly[];
  "economy:openings": Monthly[];
  "economy:temps": Monthly[];
  "economy:hours": Monthly[];
  "economy:policy": NonNullable<Economy["fed"]>;
  "economy:holdings": NonNullable<Economy["holdings"]>;
  "economy:parked": NonNullable<Economy["parked"]>;
  "economy:cash": NonNullable<Economy["cash"]>;
  "economy:funds": NonNullable<Economy["funds"]>;
  "market:now": Now;
  "market:summary": Summary;
  "market:options": Bets;
  "market:products": Product[];
  "market:flows": Flows;
  "economy:rates": Yields[];
  "economy:prices": Monthly[];
  "economy:jobless": Monthly[];
  "economy:fed": FedTone;
  "talk:mood": MarketMood;
  "talk:stories": { at: string; list: TopStory[] };
  "trades:insiders": { buys: InsiderTotal[]; sells: InsiderTotal[] };
  "trades:together": Together[];
  "trades:congress": CongressTrade[];
  "feed:x": Post[];
  "feed:reddit": Post[];
  "feed:substack": Post[];
  "feed:youtube": Post[];
}
export type Lists = { [K in keyof Kept]?: { value: Kept[K]; at: Date } };
/** The stored lists by name. One that has not been renewed for ten days is not shown. */
export async function lists(sql: Db, now: Date, keys: (keyof Kept)[]): Promise<Lists> {
  const rows = await cached<{ key: keyof Kept; value: never; updated_at: Date }[]>(
    sql,
    `lists:${keys.join()}`,
    () =>
      sql`select key, value, updated_at from desk.settings where key = any(${keys}) and updated_at <= ${now} and updated_at > ${new Date(+now - 10 * DAY)} order by key`,
  );
  return Object.fromEntries(rows.map((r) => [r.key, { value: r.value, at: r.updated_at }])) as Lists;
}
export type Known = Map<string, { name: string; story: Story | null }>;
/** Company names, and this app's own finding for each. A symbol it does not follow is absent. */
export async function known(sql: Db, now: Date, symbols: Iterable<string>): Promise<Known> {
  const wanted = [...new Set(symbols)];
  if (!wanted.length) return new Map();
  const rows = await cached<{ symbol: string; name: string; story: Story | null }[]>(
    sql,
    `known:${wanted.join()}`,
    () => sql`select i.symbol, c.name, e.story from desk.instruments i join desk.issuers c on c.id = i.issuer_id left join lateral (${STORY(sql, now, sql`c.id`)}) e on true
      where i.valid_to is null and i.security_type in ('common','adr','unit','unknown') and i.symbol = any(${wanted}) order by i.symbol`,
  );
  return new Map(rows.map((r) => [r.symbol, { name: r.name, story: r.story }]));
}
export interface FundNow extends Fund {
  price: number;
  change: number;
}
export interface Board {
  day: string;
  at: Date;
  tiles: Tile[];
  funds: FundNow[];
}
export async function board(sql: Db, l: Lists): Promise<Board | null> {
  const now = l["market:now"];
  if (!now) return null;
  const at = new Map(now.value.list.map((x) => [x.symbol, x])),
    big = await largest(sql, 100);
  return {
    day: now.value.day,
    at: now.at,
    tiles: big.flatMap((c) => {
      const x = at.get(c.symbol);
      return x ? [{ symbol: c.symbol, name: c.name, group: c.sector ?? "Other", size: c.cap, change: x.change, price: x.price }] : [];
    }),
    funds: FUNDS.flatMap((f) => {
      const x = at.get(f.symbol);
      return x ? [{ ...f, price: x.price, change: x.change }] : [];
    }),
  };
}
export interface Tick {
  label: string;
  name: string;
  href: string;
  change: number;
  note: string | null;
}
/** The strip at the top of every page: the four market funds, then the largest companies, each with a reason to look when there is one. */
export async function ticker(sql: Db, now: Date): Promise<{ day: string; list: Tick[] } | null> {
  const b = await board(sql, await lists(sql, now, ["market:now"]));
  if (!b) return null;
  const tiles = b.tiles.slice(0, 32),
    [company, coming] = await Promise.all([
      known(
        sql,
        now,
        tiles.map((t) => t.symbol),
      ),
      reports(sql, now, 35, 2, 1e10),
    ]),
    soon = etDate(new Date(+now + 14 * DAY)),
    results = new Map(coming.filter((r) => r.on_date <= soon).map((r) => [r.symbol, r.on_date]));
  return {
    day: b.day,
    list: [
      ...b.funds.filter((f) => f.group === "index").map((f) => ({ label: f.name, name: f.about, href: "/markets/etfs", change: f.change, note: null })),
      ...tiles.map((t) => ({
        label: t.symbol,
        name: t.name,
        href: `/talk/${encodeURIComponent(t.symbol)}`,
        change: t.change,
        note:
          company.get(t.symbol)?.story?.stage === "confirmed" ? "confirmed news" : results.has(t.symbol) ? `results ${shortDay(results.get(t.symbol)!)}` : null,
      })),
    ],
  };
}
export interface Moved {
  symbol: string;
  name: string;
  price: number;
  change: number;
  /** Shares traded against a normal day. */
  busy: number | null;
  story: Story | null;
}
export interface Movers {
  day: string;
  up: Moved[];
  down: Moved[];
  busy: Moved[];
  rose: number;
  fell: number;
  same: number;
}
/** The last finished day for every stock the app keeps prices for. These trade enough that a move is more than one odd order. */
export async function dayMovers(sql: Db, now: Date): Promise<Movers | null> {
  const [last] = await sql<
    { day: string | null }[]
  >`select max(session_date)::text "day" from desk.daily_bars where available_at <= ${now} and not imported and session_date <= ${etDate(now)}`;
  if (!last?.day) return null;
  const rows = await cached<(Omit<Moved, "story"> & { story: Story | null; rose: number; fell: number; same: number; list: string })[]>(
    sql,
    "day-movers",
    () => sql`with b as (select instrument_id, session_date, close::float price, close::float / nullif(lag(close::float) over w, 0) - 1 change,
          volume / nullif(avg(volume) over (partition by instrument_id order by session_date rows between 20 preceding and 1 preceding), 0) busy
        from desk.daily_bars where session_date > ${last.day!}::date - 35 and session_date <= ${last.day!} and available_at <= ${now} and not imported and adjustment = 'split'
        window w as (partition by instrument_id order by session_date)),
      t as (select i.symbol, i.issuer_id, b.price, b.change, b.busy::float busy from b join desk.instruments i on i.id = b.instrument_id
        where b.session_date = ${last.day!} and b.change is not null and not i.is_benchmark and i.valid_to is null and i.security_type in ('common','adr','unit','unknown')),
      n as (select count(*) filter (where change > 0)::int rose, count(*) filter (where change < 0)::int fell, count(*) filter (where change = 0)::int same from t),
      p as ((select *, 'up' list from t where change > 0 order by change desc, symbol limit 12) union all (select *, 'down' from t where change < 0 order by change, symbol limit 12)
        union all (select *, 'busy' from t where busy >= 2 order by busy desc, symbol limit 12))
      select p.symbol, c.name, p.price, p.change, p.busy, p.list, n.*, e.story from p join desk.issuers c on c.id = p.issuer_id cross join n left join lateral (${STORY(sql, now, sql`c.id`)}) e on true
      order by p.list, case p.list when 'down' then p.change when 'up' then -p.change else -p.busy end, p.symbol`,
  );
  const of = (list: string): Moved[] => rows.filter((r) => r.list === list),
    { rose = 0, fell = 0, same = 0 } = rows[0] ?? {};
  return { day: last.day, up: of("up"), down: of("down"), busy: of("busy"), rose, fell, same };
}
export interface Report {
  symbol: string;
  name: string;
  on_date: string;
  title: string;
  cap: number | null;
}
/** Dates on which companies are expected to publish results, the most valuable companies first within each day. */
export const reports = (sql: Db, now: Date, days: number, perDay: number, least = 0) =>
  cached<Report[]>(
    sql,
    `reports:${days}:${perDay}:${least}`,
    () => sql`select symbol, name, on_date::text, title, cap from (select i.symbol, s.name, c.on_date, c.title, s.market_cap::float cap,
        row_number() over (partition by c.on_date order by s.market_cap desc nulls last, i.symbol) n
      from desk.calendar_events c join desk.issuers s on s.id = c.issuer_id join lateral (${LISTED(sql, sql`s.id`)}) i on true
      where c.kind = 'earnings' and s.name !~* '\\mfund\\M' and coalesce(s.market_cap, 0) >= ${least} and c.cancelled_at is null and c.available_at <= ${now} and c.on_date between ${etDate(now)} and ${etDate(new Date(+now + days * DAY))}) x
      where n <= ${perDay} order by on_date, n`,
  );
export interface Out extends Judged {
  cap: number | null;
  move: number | null;
  /** False for a small company whose prices this app does not store. */
  priced: boolean;
  story: Story | null;
  known: boolean;
}
/** Results of the last three weeks, the most valuable companies first within a day, with how the price answered. */
export async function results(sql: Db, now: Date): Promise<Out[]> {
  const l = await lists(sql, now, ["results:sentisense", "results:finnhub"]),
    today = etDate(now),
    list = mergeResults(l["results:sentisense"]?.value ?? [], l["results:finnhub"]?.value ?? []).filter((r) => r.date <= today);
  if (!list.length) return [];
  const symbols = [...new Set(list.map((r) => r.symbol))],
    from = etDate(new Date(Date.parse(list.at(-1)!.date) - 7 * DAY)),
    [company, caps, bars] = await Promise.all([
      known(sql, now, symbols),
      cached<{ symbol: string; cap: number }[]>(
        sql,
        "results:caps",
        () =>
          sql`select i.symbol, c.market_cap::float cap from desk.instruments i join desk.issuers c on c.id = i.issuer_id where i.valid_to is null and c.market_cap > 0 and i.symbol = any(${symbols}) order by 1`,
      ),
      cached<{ symbol: string; days: { day: string; close: number }[] }[]>(
        sql,
        "results:bars",
        () => sql`select i.symbol, json_agg(json_build_object('day', b.session_date, 'close', b.close::float) order by b.session_date) days from desk.daily_bars b join desk.instruments i on i.id = b.instrument_id
          where i.valid_to is null and i.symbol = any(${symbols}) and b.session_date >= ${from} and b.available_at <= ${now} and not b.imported and b.adjustment = 'split' group by 1 order by 1`,
      ),
    ]),
    cap = new Map(caps.map((x) => [x.symbol, x.cap])),
    closes = new Map(bars.map((x) => [x.symbol, x.days]));
  return list
    .map((r) => ({
      ...r,
      name: company.get(r.symbol)?.name ?? r.name,
      known: company.has(r.symbol),
      cap: cap.get(r.symbol) ?? null,
      story: company.get(r.symbol)?.story ?? null,
      move: reaction(r, closes.get(r.symbol) ?? []),
      priced: closes.has(r.symbol),
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.cap ?? 0) - (a.cap ?? 0));
}
export interface News {
  title: string;
  url: string | null;
  source: string;
  at: Date;
  symbols: string[];
  story: Story | null;
}
const NEWS = { news: ["accountable", "primary"], bluesky: ["social"] };
/** Headlines this app collected itself, for companies it could name with certainty. Four each at most, or one company's results fill the page. */
export const headlines = (sql: Db, now: Date, kind: keyof typeof NEWS, n = 60) =>
  cached<News[]>(
    sql,
    `news:${kind}:${n}`,
    () => sql`with every as (select x.id, x.title, x.url, x.available_at at, s.name source,
          row_number() over (partition by (select min(m.issuer_id) from desk.document_issuers m where m.document_id = x.id and m.status = 'linked') order by x.available_at desc, x.id desc) n from desk.documents x join desk.sources s on s.id = x.source_id
        where x.deleted_at is null and x.available_at <= ${now} and x.available_at > ${new Date(+now - 5 * DAY)} and s.tier = any(${NEWS[kind]}) and x.source_id not in ('hackernews','clinicaltrials','manual')
          and coalesce(x.form_type, '') <> '4' and exists (select 1 from desk.document_issuers m where m.document_id = x.id and m.status = 'linked')),
        d as (select * from every where n <= 4 order by at desc, id desc limit ${n})
      select d.title, d.url, d.source, d.at, m.symbols, e.story from d
      join lateral (select array_agg(symbol) symbols, min(issuer_id) first from (select i.symbol, m.issuer_id from desk.document_issuers m join lateral (${LISTED(sql, sql`m.issuer_id`)}) i on true
        where m.document_id = d.id and m.status = 'linked' order by i.symbol limit 4) x) m on m.symbols is not null
      left join lateral (${STORY(sql, now, sql`m.first`)}) e on true order by d.at desc, d.id desc`,
  );
export const fedNews = (sql: Db, now: Date) =>
  sql<
    { title: string; url: string | null; at: Date }[]
  >`select title, url, coalesce(published_at, available_at) at from desk.documents where source_id = 'feed:fed' and deleted_at is null and available_at <= ${now} order by 3 desc, id desc limit 8`;
/** The stock table: SentiSense's list, with this app's own fresher prices laid over it. */
export async function stocks(sql: Db, now: Date) {
  const [l, p] = await Promise.all([lists(sql, now, ["market:stocks"]), lists(sql, now, ["market:now"])]),
    list = l["market:stocks"],
    live = p["market:now"];
  if (!list) return null;
  const symbols = list.value.map((x) => x.symbol),
    [company, ids] = await Promise.all([
      cached<{ symbol: string; name: string }[]>(
        sql,
        "stocks:names",
        () => sql`select i.symbol, c.name from desk.instruments i join desk.issuers c on c.id = i.issuer_id
          where i.valid_to is null and i.security_type in ('common','adr','unit','unknown') and i.symbol = any(${symbols}) order by 1`,
      ),
      cached<{ symbol: string; id: string; pinned: boolean }[]>(
        sql,
        "stocks:ids",
        () => sql`select i.symbol, i.id, coalesce(w.pinned, false) pinned from desk.instruments i left join desk.watchlist w on w.instrument_id = i.id
          where i.valid_to is null and i.security_type in ('common','adr','unit','unknown') and i.symbol = any(${symbols}) order by 1`,
      ),
    ]),
    names = new Map(company.map((x) => [x.symbol, x.name])),
    own = new Map(ids.map((x) => [x.symbol, x])),
    // An older reading must not replace a newer one.
    fresh = new Map(live && live.at >= new Date(+list.at - 6 * 3_600_000) ? live.value.list.map((x) => [x.symbol, x]) : []);
  return {
    at: list.at,
    day: live?.value.day ?? etDate(list.at),
    pricedAt: live?.at ?? list.at,
    priced: list.value.filter((x) => fresh.has(x.symbol)).length,
    rows: list.value.map((x) => {
      const f = fresh.get(x.symbol);
      return {
        ...x,
        name: names.get(x.symbol) ?? "",
        id: own.get(x.symbol)?.id ?? null,
        pinned: own.get(x.symbol)?.pinned ?? false,
        price: f?.price ?? x.price,
        change: f?.change ?? x.change,
        volume: f?.volume ?? x.volume,
      };
    }),
  };
}
export async function etfs(sql: Db, now: Date) {
  const [l, p] = await Promise.all([lists(sql, now, ["market:etfs"]), lists(sql, now, ["market:now"])]),
    list = l["market:etfs"],
    live = p["market:now"];
  if (!list) return null;
  const fresh = new Map(live && live.at >= new Date(+list.at - 6 * 3_600_000) ? live.value.list.map((x) => [x.symbol, x]) : []);
  return {
    at: list.at,
    rows: list.value.map((x) => {
      const f = fresh.get(x.symbol);
      return { ...x, price: f?.price ?? x.price, change: f?.change ?? x.change, volume: f?.volume ?? x.volume };
    }),
  };
}
const ECONOMY = {
  "economy:rates": "rates",
  "economy:real": "real",
  "economy:prices": "prices",
  "economy:core": "core",
  "economy:factory": "factory",
  "economy:jobless": "jobless",
  "economy:jobs": "jobs",
  "economy:pay": "pay",
  "economy:openings": "openings",
  "economy:temps": "temps",
  "economy:hours": "hours",
  "economy:policy": "fed",
  "economy:holdings": "holdings",
  "economy:parked": "parked",
  "economy:cash": "cash",
  "economy:funds": "funds",
} as const satisfies Partial<Record<keyof Kept, keyof Economy>>;
export async function economy(sql: Db, now: Date): Promise<Economy> {
  const l = await lists(sql, now, Object.keys(ECONOMY) as (keyof typeof ECONOMY)[]);
  return Object.fromEntries(Object.entries(ECONOMY).flatMap(([from, to]) => (l[from as keyof Lists] ? [[to, l[from as keyof Lists]!.value]] : [])));
}
