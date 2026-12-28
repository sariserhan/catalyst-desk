import type postgres from "postgres";
import { subjectsOf, socialMatches, canonicalUrl, companyKey, sha, similarity, type AliasRow, type Match } from "@/domain/identity";
import { dealTarget, extract, familyOf, sameStep, type ExtractContext, type Stage, type Tier, type Told } from "@/domain/extract";
import { scheduledDate } from "@/domain/schedule";
import { etDate } from "@/domain/time";
import { cached, cachedGroups, type Db, type Tx } from "@/server/db";

export interface DocumentInput {
  externalId: string;
  title: string;
  excerpt: string;
  url: string | null;
  publishedAt: Date | null;
  publishedDate: string | null;
  tz: string | null;
  author?: string | null;
  formType?: string | null;
  accession?: string | null;
  issuerIds?: string[];
  rootUrl?: string | null;
  subject?: string;
  counterparty?: string | null;
  milestoneAt?: Date | null;
  /** Tickers the provider filed this story under. They settle an ambiguous name in the headline and nothing else. */
  about?: string[];
  /** Replies about a known story. Kept for reading, never as evidence. */
  discussion?: boolean;
  hints?: Omit<ExtractContext, "tier" | "formType">;
  deleted?: boolean;
  /**
   * For a registry. The first sight of a record is only its starting point. Later this says what changed since the stored text,
   * and null means nothing worth a story did.
   */
  changed?: (before: string) => { title: string; direction: "negative" | "unknown" } | null;
}
export interface IngestResult {
  added: number;
  unchanged: number;
  events: number[];
}
const HOUR = 3600_000;

export async function loadAliases(sql: Db | Tx): Promise<AliasRow[]> {
  return cached<AliasRow[]>(
    sql,
    "aliases",
    () =>
      sql`select a.issuer_id as "issuerId", a.kind, a.norm from desk.aliases a join desk.issuers s on s.id = a.issuer_id where a.valid_to is null and s.kind <> 'fund' order by a.id`,
  );
}
const hashOf = (d: DocumentInput) => sha(JSON.stringify([d.title, d.excerpt, d.url]));
/** Single path for every provider, manual entry and the demo. Re-running it changes nothing. */
export async function ingestDocuments(sql: Db, sourceId: string, docs: DocumentInput[], now: Date, aliases?: AliasRow[]): Promise<IngestResult> {
  const [source] = await sql<{ tier: Tier; retention_days: number | null }[]>`select tier, retention_days from desk.sources where id = ${sourceId}`;
  if (!source) throw new Error(`unknown source ${sourceId}`);
  const known = aliases ?? (await loadAliases(sql)),
    out: IngestResult = { added: 0, unchanged: 0, events: [] };
  // Most of a feed was read before, so everything unchanged is recognised with one question.
  const times = Map.groupBy(docs, (d) => d.externalId),
    single = docs.filter((d) => !d.deleted && times.get(d.externalId)!.length === 1);
  const fresh = new Set(
      single.length
        ? (
            await sql<{ id: string }[]>`select x.id from unnest(${single.map((d) => d.externalId)}::text[], ${single.map(hashOf)}::text[]) x(id, hash)
              where x.hash is distinct from (select content_hash from desk.documents where source_id = ${sourceId} and external_id = x.id order by revision desc limit 1)`
          ).map((x) => x.id)
        : [],
    ),
    skip = new Set(single.filter((d) => !fresh.has(d.externalId)));
  out.unchanged = skip.size;
  for (const d of docs) {
    if (skip.has(d)) continue;
    const r = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`${sourceId}|${d.externalId}`}))`;
      return ingestOne(tx, sourceId, source.tier, source.retention_days, d, now, known);
    });
    if (r === null) out.unchanged++;
    else {
      out.added++;
      out.events.push(...r);
    }
  }
  out.events = [...new Set(out.events)];
  return out;
}
async function ingestOne(
  tx: Tx,
  sourceId: string,
  tier: Tier,
  retention: number | null,
  d: DocumentInput,
  now: Date,
  aliases: AliasRow[],
): Promise<number[] | null> {
  const [prior] = await tx<{ id: string; revision: number; content_hash: string; origin_group_id: string; excerpt: string }[]>`
    select id, revision, content_hash, origin_group_id, excerpt from desk.documents where source_id = ${sourceId} and external_id = ${d.externalId} order by revision desc limit 1`;
  if (d.deleted) {
    // Keep the tombstone, drop the content.
    if (prior)
      await tx`update desk.documents set title = '[removed at source]', excerpt = '', author = null, url = null, deleted_at = ${now} where source_id = ${sourceId} and external_id = ${d.externalId} and deleted_at is null`;
    return null;
  }
  const hash = hashOf(d);
  if (prior?.content_hash === hash) return null;
  const text = `${d.title}. ${d.excerpt}`;
  const matches: Match[] = d.issuerIds
    ? d.issuerIds.map((issuerId) => ({ issuerId, method: "provider", status: "linked" }))
    : subjectsOf(d.title, d.excerpt, aliases, familyOf(d.title) !== "other", d.about);
  const linked = matches.filter((m) => m.status === "linked").map((m) => m.issuerId);
  const origin = prior?.origin_group_id ?? (await originFor(tx, sourceId, d, text, linked, now));
  const late = d.publishedAt !== null && now.getTime() - d.publishedAt.getTime() > 72 * HOUR;
  const [doc] = await tx<{ id: string }[]>`insert into desk.documents ${tx({
    source_id: sourceId,
    external_id: d.externalId,
    revision: (prior?.revision ?? 0) + 1,
    supersedes_id: prior?.id ?? null,
    url: d.url,
    title: d.title,
    excerpt: d.excerpt,
    author: d.author ?? null,
    form_type: d.formType ?? null,
    accession: d.accession ?? null,
    published_at: d.publishedAt,
    published_date: d.publishedDate,
    published_precision: d.publishedAt ? "instant" : d.publishedDate ? "date" : "unknown",
    published_tz: d.tz,
    first_observed_at: now,
    available_at: now,
    late_backfill: late,
    content_hash: hash,
    origin_group_id: origin,
    meta: tx.json(d.discussion ? { discussion: true } : {}),
    expires_at: retention ? new Date(now.getTime() + retention * 24 * HOUR) : null,
  })} returning id`;
  for (const m of matches)
    await tx`insert into desk.document_issuers (document_id, issuer_id, method, status) values (${doc!.id}, ${m.issuerId}, ${m.method}, ${m.status}) on conflict do nothing`;
  if (d.discussion) return [];
  if (d.changed) {
    const news = prior ? d.changed(prior.excerpt) : null;
    if (!news) return [];
    d = { ...d, title: news.title, hints: { ...d.hints, known: { family: "regulatory", direction: news.direction } } };
  }
  const events: number[] = [],
    dated = tier === "primary" && linked.length === 1 ? scheduledDate(text, etDate(now)) : null;
  if (dated)
    await tx`insert into desk.calendar_events (issuer_id, kind, title, on_date, binary_risk, source_url, added_by, available_at) values (${linked[0]!}, ${dated.kind}, ${d.title}, ${dated.date}, ${dated.binary}, ${d.url}, 'announcement', ${now}) on conflict do nothing`;
  for (const issuerId of linked) {
    const e = await attach(tx, issuerId, doc!.id, origin, tier, d, now, late);
    if (e) events.push(e);
  }
  return events;
}
/** The owner corrects which company a document is about. Past decisions keep the inputs they had. */
export async function relink(sql: Db, documentId: string, from: string | null, to: string, now: Date): Promise<number | null> {
  return sql.begin(async (tx) => {
    const [d] = await tx<
      {
        title: string;
        excerpt: string;
        url: string | null;
        published_at: Date | null;
        published_date: string | null;
        form_type: string | null;
        origin_group_id: string;
        tier: Tier;
        late_backfill: boolean;
      }[]
    >`select d.title, d.excerpt, d.url, d.published_at, d.published_date::text, d.form_type, d.origin_group_id, d.late_backfill, s.tier from desk.documents d join desk.sources s on s.id = d.source_id where d.id = ${documentId} and d.deleted_at is null`;
    if (!d) return null;
    if (from && from !== to) {
      await tx`update desk.document_issuers set status = 'rejected' where document_id = ${documentId} and issuer_id = ${from}`;
      // An event whose every document was moved away has nothing left to support it.
      const gone = await tx<
        { id: string; stage: string }[]
      >`select e.id, e.stage from desk.events e where e.issuer_id = ${from} and e.stage <> 'superseded' and exists (select 1 from desk.claims c where c.event_id = e.id and c.document_id = ${documentId})
        and not exists (select 1 from desk.claims c join desk.document_issuers i on i.document_id = c.document_id and i.issuer_id = ${from} where c.event_id = e.id and i.status = 'linked')`;
      for (const e of gone) {
        await tx`update desk.events set stage = 'superseded' where id = ${e.id}`;
        await tx`insert into desk.event_transitions (event_id, from_stage, to_stage, cause, document_id, at) values (${e.id}, ${e.stage}, 'superseded', 'company corrected by you', ${documentId}, ${now})`;
      }
    }
    await tx`insert into desk.document_issuers (document_id, issuer_id, method, status) values (${documentId}, ${to}, 'owner', 'linked') on conflict (document_id, issuer_id) do update set status = 'linked', method = 'owner'`;
    return attach(
      tx,
      to,
      documentId,
      d.origin_group_id,
      d.tier,
      {
        externalId: "",
        title: d.title,
        excerpt: d.excerpt,
        url: d.url,
        publishedAt: d.published_at,
        publishedDate: d.published_date,
        tz: null,
        formType: d.form_type,
        subject: `doc:${documentId}`,
      },
      now,
      d.late_backfill,
    );
  });
}
/** Raise this when identity or extraction rules change, so stored documents are read again once. */
export const MATCHING = 12;
/**
 * Reads recent news and posts again under the current matching rules. Nothing is deleted: a wrong link is marked rejected,
 * and an event left without support is superseded with the reason. Links made by the owner or by a filing are never touched.
 */
export async function recheckMatches(sql: Db, now: Date): Promise<{ dropped: number; linked: number; withdrawn: number }> {
  const out = { dropped: 0, linked: 0, withdrawn: 0 },
    [done] = await sql<{ value: number }[]>`select value from desk.settings where key = 'matching'`;
  // A later story can connect two events that looked unrelated, so this part runs every time.
  if (done && Number(done.value) >= MATCHING) return { ...out, withdrawn: await sql.begin((tx) => foldRepeats(tx, now)) };
  await sql.begin(async (tx) => {
    const aliases = await loadAliases(tx),
      docs = await tx<
        {
          id: string;
          source_id: string;
          tier: Tier;
          title: string;
          excerpt: string;
          url: string | null;
          published_at: Date | null;
          origin_group_id: string;
          links: { issuer: string; status: string; method: string }[] | null;
        }[]
      >`select d.id, d.source_id, s.tier, d.title, d.excerpt, d.url, d.published_at, d.origin_group_id, (select jsonb_agg(jsonb_build_object('issuer', m.issuer_id, 'status', m.status, 'method', m.method)) from desk.document_issuers m where m.document_id = d.id) links
        from desk.documents d join desk.sources s on s.id = d.source_id where s.tier in ('accountable','social') and d.form_type is null and d.deleted_at is null and d.first_observed_at > ${new Date(+now - 30 * 24 * HOUR)} order by d.id`,
      fresh = new Map<string, Match[]>(),
      add: [(typeof docs)[number], string][] = [];
    for (const d of docs) {
      const m =
        d.source_id === "bluesky"
          ? socialMatches(d.title, aliases)
          : subjectsOf(
              d.title,
              d.excerpt,
              aliases,
              familyOf(d.title) !== "other",
              // A provider's own filing is not stored, so a link it settled earlier stays.
              [],
            );
      fresh.set(d.id, m);
      const had = new Map((d.links ?? []).map((l) => [l.issuer, l]));
      for (const [issuer, l] of had) {
        if (l.method === "owner" || l.status === "rejected") continue;
        // The provider's ticker settled this name. It stands for as long as the headline still names the company.
        if (l.method === "name and ticker" && m.some((x) => x.issuerId === issuer)) continue;
        const to = m.find((x) => x.issuerId === issuer)?.status ?? "rejected";
        if (to === l.status) continue;
        await tx`update desk.document_issuers set status = ${to} where document_id = ${d.id} and issuer_id = ${issuer}`;
        if (to === "linked") add.push([d, issuer]);
        else if (l.status === "linked") out.dropped++;
      }
      for (const x of m)
        if (!had.has(x.issuerId)) {
          await tx`insert into desk.document_issuers (document_id, issuer_id, method, status) values (${d.id}, ${x.issuerId}, ${x.method}, ${x.status}) on conflict do nothing`;
          if (x.status === "linked") add.push([d, x.issuerId]);
        }
    }
    const byId = new Map(docs.map((d) => [d.id, d])),
      events = await tx<
        { id: string; issuer_id: string; family: string; stage: string; docs: string[] }[]
      >`select e.id, e.issuer_id, e.family, e.stage, array_agg(c.document_id::text order by c.id) docs from desk.events e join desk.claims c on c.event_id = e.id where e.stage <> 'superseded' group by e.id order by e.id`;
    for (const e of events) {
      // Any document outside this pass, such as a filing or an owner's note, keeps the event.
      const held = e.docs.every((id) => byId.has(id)),
        standing = e.docs.filter((id) => {
          const d = byId.get(id);
          if (!d) return true;
          const [link] = [d.links?.find((l) => l.issuer === e.issuer_id)],
            still =
              link?.method === "owner" ||
              fresh.get(id)!.some((m) => m.issuerId === e.issuer_id && (m.status === "linked" || link?.method === "name and ticker"));
          return still && extract(d.title, d.excerpt, { tier: d.tier }).family === e.family;
        }),
        target = e.family === "merger" && held ? dealTarget(byId.get(e.docs[0]!)!.title) : null;
      if (standing.length) {
        if (target) await tx`update desk.events set counterparty = coalesce(counterparty, ${target}) where id = ${e.id}`;
        continue;
      }
      await tx`update desk.events set stage = 'superseded' where id = ${e.id}`;
      await tx`insert into desk.event_transitions (event_id, from_stage, to_stage, cause, at) values (${e.id}, ${e.stage}, 'superseded', 'not about this company, or not news, under the current matching rules', ${now})`;
      out.withdrawn++;
    }
    for (const [d, issuer] of add) {
      if (d.published_at && +now - +d.published_at > 72 * HOUR) continue;
      out.linked++;
      await attach(
        tx,
        issuer,
        d.id,
        d.origin_group_id,
        d.tier,
        { externalId: "", title: d.title, excerpt: d.excerpt, url: d.url, publishedAt: d.published_at, publishedDate: null, tz: null },
        now,
        false,
      );
    }
    out.withdrawn += await foldRepeats(tx, now);
    await tx`insert into desk.settings values ('matching', ${tx.json(MATCHING)}, ${now}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
  });
  return out;
}
/** Joins stored events that the arrival rules would now keep as one. The best supported one stays and is not marked as fresh, so an old story does not look new. */
async function foldRepeats(tx: Tx, now: Date): Promise<number> {
  const ids = (
      await cached<{ id: string }[]>(
        tx,
        "repeat-ids",
        () => tx`select e.id::text from desk.events e
      where e.family in ('regulatory','insider','merger') and e.stage in ('unverified','reported','confirmed') and e.first_detected_at > ${new Date(+now - 15 * 24 * HOUR)}
      order by array_position(array['confirmed','reported','unverified'], e.stage), e.id`,
      )
    ).map((e) => e.id),
    stored = await cachedGroups<{
      id: string;
      issuer_id: string;
      issuer: string;
      family: string;
      stage: Stage;
      at: Date;
      told: Told[];
      routine: boolean;
      counterparty: string | null;
      party: string | null;
    }>(
      tx,
      "repeats",
      ids,
      "id",
      (some) => tx`
      select e.id, e.issuer_id, s.name issuer, e.family, e.stage, e.counterparty, null party, e.first_detected_at at, jsonb_agg(jsonb_build_object('title', o.title, 'body', o.excerpt) order by c.id) told, bool_and(o.form_type = '4' and c.facts->>'insiderCode' is distinct from 'P') is true routine
      from desk.events e join desk.issuers s on s.id = e.issuer_id join desk.claims c on c.event_id = e.id join desk.documents o on o.id = c.document_id
      where e.id = any(${some}::bigint[])
      group by e.id, s.name order by array_position(array['confirmed','reported','unverified'], e.stage), e.id`,
    ),
    // Folding adds to these, so the shared copy is left alone.
    rows = stored.map((e) => ({ ...e, told: [...e.told] })),
    kept: (typeof rows)[number][] = [];
  let folded = 0;
  for (const e of rows) {
    const target = e.family === "merger" ? (e.counterparty ?? dealTarget(e.told[0]!.title)) : null;
    e.party = target ? companyKey(target) : null;
    const first = kept.find(
      (k) =>
        k.issuer_id === e.issuer_id &&
        k.family === e.family &&
        // A filing or announcement stays apart from talk about it. The usual rules decide what confirms what.
        (k.stage === e.stage || k.stage !== "confirmed") &&
        (e.family === "insider"
          ? k.routine && e.routine
          : e.family === "merger"
            ? k.party !== null && k.party === e.party
            : Math.abs(+e.at - +k.at) < 5 * 24 * HOUR && k.told.some((a) => e.told.some((b) => sameStep(a, b, e.issuer)))),
    );
    if (!first) {
      kept.push(e);
      continue;
    }
    await tx`select pg_advisory_xact_lock(hashtext(${`event|${e.issuer_id}`}))`;
    first.told.push(...e.told);
    await tx`update desk.events k set first_detected_at = least(k.first_detected_at, e.first_detected_at) from desk.events e where k.id = ${first.id} and e.id = ${e.id}`;
    await tx`insert into desk.claims (event_id, document_id, text, stage, polarity, facts, available_at) select ${first.id}, document_id, text, stage, polarity, facts, ${now} from desk.claims where event_id = ${e.id} order by id on conflict do nothing`;
    await tx`insert into desk.evidence (claim_id, document_id, origin_group_id, stance, independence, available_at)
      select n.id, v.document_id, v.origin_group_id, v.stance, case when exists (select 1 from desk.evidence w join desk.claims k on k.id = w.claim_id where k.event_id = ${first.id} and w.origin_group_id = v.origin_group_id) then 'repeat' else 'unknown' end, ${now}
      from desk.evidence v join desk.claims c on c.id = v.claim_id join desk.claims n on n.event_id = ${first.id} and n.document_id = c.document_id where c.event_id = ${e.id} order by v.id on conflict do nothing`;
    await tx`update desk.events set stage = 'superseded' where id = ${e.id}`;
    await tx`insert into desk.event_transitions (event_id, from_stage, to_stage, cause, at) values (${e.id}, ${e.stage}, 'superseded', ${`${e.family === "merger" ? "same deal" : "same news"} as event ${first.id}`}, ${now})`;
    folded++;
  }
  // What was just joined may connect to one compared earlier.
  return folded ? folded + (await foldRepeats(tx, now)) : 0;
}
/** Reposts, shared links and near-identical wording trace back to one root. */
async function originFor(tx: Tx, sourceId: string, d: DocumentInput, text: string, issuers: string[], now: Date): Promise<string> {
  const link = d.rootUrl ?? d.url,
    key = d.accession ? `accession:${d.accession}` : link ? `url:${canonicalUrl(link)}` : `id:${sourceId}:${d.externalId}`;
  const [exact] = await tx<{ id: string }[]>`select id from desk.origin_groups where root_key = ${key}`;
  if (exact) return exact.id;
  if (issuers.length) {
    const near = await tx<{ origin: string; body: string }[]>`
      select distinct on (d.origin_group_id) d.origin_group_id as origin, d.title || '. ' || d.excerpt as body
      from desk.documents d join desk.document_issuers i on i.document_id = d.id
      where i.issuer_id in ${tx(issuers)} and d.available_at > ${new Date(now.getTime() - 5 * 24 * HOUR)} and d.deleted_at is null
      order by d.origin_group_id, d.id limit 200`;
    const hit = near.find((n) => similarity(n.body, text) >= 0.6);
    if (hit) return hit.origin;
  }
  const [made] = await tx<
    { id: string }[]
  >`insert into desk.origin_groups (root_key, first_observed_at) values (${key}, ${now}) on conflict (root_key) do update set root_key = excluded.root_key returning id`;
  return made!.id;
}
const RANK: Record<string, number> = { unverified: 0, reported: 1, confirmed: 2 };
export function nextStage(from: Stage, incoming: Stage, denial: boolean, tier: Tier): Stage {
  if (denial) return tier === "primary" ? "denied" : from === "denied" ? "denied" : "disputed";
  if (from === "denied" || from === "disputed") return tier === "primary" && incoming === "confirmed" ? "confirmed" : from;
  if (from === "expired") return incoming;
  return (RANK[incoming] ?? -1) > (RANK[from] ?? -1) ? incoming : from;
}
async function attach(
  tx: Tx,
  issuerId: string,
  documentId: string,
  origin: string,
  tier: Tier,
  d: DocumentInput,
  now: Date,
  late: boolean,
): Promise<number | null> {
  await tx`select pg_advisory_xact_lock(hashtext(${`event|${issuerId}`}))`;
  const [fact] = await tx<
    { value: string }[]
  >`select value from desk.financial_facts where issuer_id = ${issuerId} and concept = 'revenue_ttm' and available_at <= ${now} order by period_end desc, filed_on desc limit 1`;
  const x = extract(d.title, d.excerpt, { tier, formType: d.formType, trailingRevenue: fact ? Number(fact.value) : null, ...d.hints });
  if (x.family === "other" && !d.subject && !x.denial) return null;
  const other = d.counterparty ?? (x.family === "merger" ? dealTarget(d.title) : null),
    party = other ? companyKey(other) : null;
  // Grants, exercises and sales a company's insiders file together are one disclosure. An open-market purchase is never folded into them.
  const filing = x.family === "insider" && d.formType === "4" ? (x.facts.insiderCode === "P" ? "purchase" : "routine") : null;
  const all = await tx<
    {
      id: string;
      stage: Stage;
      title: string;
      same_origin: boolean;
      subject_key: string;
      counterparty: string | null;
      family: string;
      issuer: string;
      told: Told[] | null;
      filing: string | null;
    }[]
  >`
    select e.id, e.stage, e.title, e.subject_key, e.counterparty, e.family, (select name from desk.issuers where id = e.issuer_id) issuer,
      (select jsonb_agg(jsonb_build_object('title', o.title, 'body', o.excerpt)) from desk.claims c join desk.documents o on o.id = c.document_id where c.event_id = e.id and c.available_at > ${new Date(now.getTime() - 5 * 24 * HOUR)}) told,
      (select case when bool_and(o.form_type = '4') then case when bool_or(c.facts->>'insiderCode' = 'P') then 'purchase' else 'routine' end end
        from desk.claims c join desk.documents o on o.id = c.document_id where c.event_id = e.id) filing,
      exists (select 1 from desk.evidence v join desk.claims c on c.id = v.claim_id where c.event_id = e.id and v.origin_group_id = ${origin}) as same_origin
    from desk.events e where e.issuer_id = ${issuerId} and (e.family = ${x.family} or e.subject_key = ${d.subject ?? ""} or ${x.denial}) and e.stage <> 'superseded' and e.last_material_at > ${new Date(now.getTime() - 15 * 24 * HOUR)}
    order by e.last_material_at desc`;
  const recent = filing ? all.filter((e) => e.family !== "insider" || !e.filing || e.filing === filing) : all;
  const event =
    recent.find((e) => e.same_origin) ??
    (filing === "routine" ? recent.find((e) => e.filing === "routine") : undefined) ??
    (x.family === "regulatory" && !d.subject
      ? recent.find((e) => e.family === "regulatory" && e.told?.some((t) => sameStep(t, { title: d.title, body: d.excerpt }, e.issuer)))
      : undefined) ??
    recent.find((e) => (d.subject ? e.subject_key === d.subject : false)) ??
    recent.find(
      (e) =>
        !d.subject &&
        (!party || !e.counterparty || companyKey(e.counterparty) === party) &&
        (similarity(e.title, d.title) >= 0.35 || (party !== null && e.counterparty !== null) || (x.denial && recent.length === 1)),
    );
  // A denial needs something to deny.
  if (x.family === "other" && !d.subject && !event) return null;
  const facts = {
    ...x.facts,
    materiality: x.materiality,
    materialityRule: x.materialityRule,
    surprise: x.surprise,
    surpriseRule: x.surpriseRule,
    manipulation: x.manipulation,
    tier,
  } as unknown as postgres.JSONValue;
  let id: string;
  const repeat = event?.same_origin ?? false;
  if (!event) {
    const [made] = await tx<{ id: string }[]>`insert into desk.events ${tx({
      issuer_id: issuerId,
      family: x.family,
      subject_key: d.subject ?? sha(`${origin}|${party ?? ""}`).slice(0, 24),
      counterparty: other,
      title: d.title,
      stage: x.stage,
      direction: x.direction,
      first_public_at: d.publishedAt,
      public_time_verified: d.publishedAt !== null && tier === "primary",
      first_detected_at: now,
      last_material_at: late ? d.publishedAt! : now,
      recheck_at: x.stage === "confirmed" ? null : new Date(now.getTime() + 2 * HOUR),
      milestone_at: d.milestoneAt ?? null,
    })} on conflict (issuer_id, family, subject_key) do update set title = desk.events.title returning id`;
    id = made!.id;
    await tx`insert into desk.event_transitions (event_id, to_stage, cause, document_id, at) values (${id}, ${x.stage}, 'first observed', ${documentId}, ${now})`;
  } else {
    id = event.id;
    const to = nextStage(event.stage, x.stage, x.denial, tier);
    const [revised] =
      await tx`select 1 from desk.claims c join desk.documents o on o.id = c.document_id join desk.documents n on n.id = ${documentId} where c.event_id = ${id} and o.source_id = n.source_id and o.external_id = n.external_id and o.id <> n.id limit 1`;
    // A repeat never refreshes the story. A new root, a real revision or a stage change does.
    if (to !== event.stage || !repeat || revised)
      await tx`update desk.events set stage = ${to}, last_material_at = ${now}, milestone_at = coalesce(${d.milestoneAt ?? null}, milestone_at),
      direction = ${x.denial ? "negative" : to !== event.stage && x.direction !== "unknown" ? x.direction : tx`direction`} where id = ${id}`;
    if (to !== event.stage)
      await tx`insert into desk.event_transitions (event_id, from_stage, to_stage, cause, document_id, at) values (${id}, ${event.stage}, ${to}, ${x.denial ? "denial" : "new evidence"}, ${documentId}, ${now})`;
  }
  const [claim] = await tx<{ id: string }[]>`insert into desk.claims (event_id, document_id, text, stage, polarity, facts, available_at)
    values (${id}, ${documentId}, ${d.title}, ${x.stage}, ${x.direction}, ${tx.json(facts)}, ${now}) on conflict (event_id, document_id) do update set text = excluded.text returning id`;
  await tx`insert into desk.evidence (claim_id, document_id, origin_group_id, stance, independence, available_at)
    values (${claim!.id}, ${documentId}, ${origin}, ${x.denial ? "contradicts" : "supports"}, ${repeat ? "repeat" : !event || (tier === "primary" && filing !== "routine") ? "root" : "unknown"}, ${now}) on conflict do nothing`;
  return Number(id);
}
