import { rank, type Talked } from "@/domain/talk";
import type { MarketMood, TopStory } from "@/providers/sentisense";
import { cached, type Db } from "./db";
export interface Story {
  id: string;
  title: string;
  stage: string;
}
export interface TalkRow extends Talked {
  issuer_id: string;
  name: string;
  tone: string | null;
  scores: (number | null)[] | null;
  shares: { where: string; share: number; tone: string | null }[] | null;
  headlines: { title: string; tone: number | null }[] | null;
  reddit_at: Date | null;
  read_at: Date | null;
  pinned: boolean;
  story: Story | null;
}
const DAY = 86_400_000;
/** One share class stands for the company, so Alphabet is not listed four times. */
const LISTED = (sql: Db, issuer: ReturnType<Db>) =>
  sql`select i.id, i.symbol from desk.instruments i where i.issuer_id = ${issuer} and i.valid_to is null and i.security_type in ('common','adr') order by i.security_type = 'common' desc, length(i.symbol), i.symbol limit 1`;
/** The best proven story of the last week. Only stories that were judged have a page to open. */
const STORY = (sql: Db, now: Date, issuer: ReturnType<Db>) =>
  sql`select json_build_object('id', e.id::text, 'title', e.title, 'stage', e.stage) story from desk.events e
    where e.issuer_id = ${issuer} and e.relation = 'direct' and e.stage in ('confirmed','reported','unverified','disputed','denied') and e.first_detected_at <= ${now} and e.last_material_at > ${new Date(+now - 7 * DAY)}
      and exists (select 1 from desk.decisions d where d.event_id = e.id and d.decided_at <= ${now})
    order by array_position(array['confirmed','reported','disputed','denied','unverified'], e.stage), e.last_material_at desc limit 1`;
/** Everything counted recently, one row per company. */
export async function talk(sql: Db, now: Date): Promise<TalkRow[]> {
  return cached<TalkRow[]>(
    sql,
    "talk",
    () => sql`with latest as (select max(at) at from desk.attention where source_id = 'ape:all-stocks' and at <= ${now} and at > ${new Date(+now - DAY)}),
      r as (select a.issuer_id, a.mentions, a.prior_mentions, a.at from desk.attention a, latest where a.source_id = 'ape:all-stocks' and a.at = latest.at),
      u as (select issuer_id, round(avg(m)) usual from (select a.issuer_id, avg(a.mentions) m from desk.attention a, latest where a.source_id = 'ape:all-stocks' and a.at > latest.at - interval '15 days' and a.at <= latest.at - interval '1 day'
        group by a.issuer_id, floor(extract(epoch from latest.at - a.at) / 86400)) x group by issuer_id having count(*) >= 5),
      s as (select distinct on (issuer_id) issuer_id, at, mentions, detail from desk.attention where source_id = 'sentisense' and at <= ${now} and at > ${new Date(+now - 4 * DAY)} order by issuer_id, at desc)
      select coalesce(r.issuer_id, s.issuer_id) issuer_id, i.symbol, c.name, r.mentions reddit, u.usual::int reddit_average, r.prior_mentions reddit_yesterday, r.at reddit_at,
        s.mentions, (s.detail->>'usual')::int usual, s.detail->>'tone' tone, s.detail->'scores' scores, s.detail->'shares' shares, s.detail->'headlines' headlines, s.at read_at,
        exists (select 1 from desk.watchlist w where w.instrument_id = i.id and w.pinned) pinned, e.story
      from r full join s on s.issuer_id = r.issuer_id left join u on u.issuer_id = r.issuer_id
      join desk.issuers c on c.id = coalesce(r.issuer_id, s.issuer_id) join lateral (${LISTED(sql, sql`c.id`)}) i on true left join lateral (${STORY(sql, now, sql`c.id`)}) e on true order by i.symbol`,
  );
}
export interface Mover {
  symbol: string;
  name: string;
  mentions: number;
  month: number;
  week: number;
  story: Story | null;
}
export interface TalkPage {
  rows: ReturnType<typeof rank<TalkRow>>;
  movers: Mover[];
  mood: MarketMood | null;
  stories: { at: string; list: TopStory[] } | null;
}
export async function talkPage(sql: Db, now: Date): Promise<TalkPage> {
  const [rows, movers, extra] = await Promise.all([
      talk(sql, now),
      cached<Mover[]>(
        sql,
        "movers",
        () => sql`select i.symbol, c.name, a.mentions, (a.detail->>'month')::int "month", (a.detail->>'week')::int week, e.story
        from desk.attention a join desk.issuers c on c.id = a.issuer_id join lateral (${LISTED(sql, sql`c.id`)}) i on true left join lateral (${STORY(sql, now, sql`c.id`)}) e on true
        where a.source_id = 'sentisense:movers' and a.at = (select max(at) from desk.attention where source_id = 'sentisense:movers' and at <= ${now} and at > ${new Date(+now - 5 * DAY)}) order by abs((a.detail->>'week')::int - (a.detail->>'month')::int) desc, i.symbol`,
      ),
      sql<
        { key: string; value: unknown }[]
      >`select key, value from desk.settings where key in ('talk:mood','talk:stories') and updated_at <= ${now} and updated_at > ${new Date(+now - 5 * DAY)}`,
    ]),
    get = (k: string) => extra.find((x) => x.key === k)?.value ?? null;
  return { rows: rank(rows), movers, mood: get("talk:mood") as MarketMood | null, stories: get("talk:stories") as TalkPage["stories"] };
}
export interface TalkStock {
  issuer_id: string;
  symbol: string;
  name: string;
  row: ReturnType<typeof rank<TalkRow>>["loud"][number] | TalkRow | null;
  links: { url: string; where: string; by: string | null; at: string; tone: string | null }[];
  linksAt: Date | null;
  stories: (Story & { at: Date })[];
}
export async function talkStock(sql: Db, now: Date, symbol: string): Promise<TalkStock | null> {
  const [c] = await sql<
    { issuer_id: string; symbol: string; name: string }[]
  >`select s.id issuer_id, i.symbol, s.name from desk.instruments i join desk.issuers s on s.id = i.issuer_id
    where i.symbol = ${symbol} and i.valid_to is null and i.security_type in ('common','adr') limit 1`;
  if (!c) return null;
  const [rows, links, stories] = await Promise.all([
      talk(sql, now),
      sql<
        { at: Date; links: TalkStock["links"] | null }[]
      >`select at, detail->'links' links from desk.attention where source_id = 'sentisense:posts' and issuer_id = ${c.issuer_id} and at <= ${now} and at > ${new Date(+now - 7 * DAY)} order by at desc limit 1`,
      sql<
        TalkStock["stories"]
      >`select e.id::text, e.title, e.stage, e.last_material_at at from desk.events e where e.issuer_id = ${c.issuer_id} and e.stage <> 'superseded' and e.first_detected_at <= ${now}
        and exists (select 1 from desk.decisions d where d.event_id = e.id and d.decided_at <= ${now}) order by e.stage = 'expired', e.last_material_at desc limit 8`,
    ]),
    { loud, normal } = rank(rows),
    mine = (r: TalkRow) => r.issuer_id === c.issuer_id;
  return { ...c, row: [...loud, ...normal].find(mine) ?? rows.find(mine) ?? null, links: links[0]?.links ?? [], linksAt: links[0]?.at ?? null, stories };
}
