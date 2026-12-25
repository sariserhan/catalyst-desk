"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DEFAULTS, paramsSchema } from "@/domain/config";
import { dateTime } from "@/components/format";
import { validateBars, validateEvents } from "@/domain/csv";
import { sha } from "@/domain/identity";
import { encodeFilter, filterSchema, parseQuery, SECTORS } from "@/domain/search";
import { splitFactor } from "@/domain/splits";
import { etDate, etInstant } from "@/domain/time";
import { advanceTo, nextEventAt, nextSessionAt, resetDemo } from "@/demo/sim";
import { instrumentIds } from "@/engine/apply";
import { currentConfig, evaluateEvent, saveConfig } from "@/engine/evaluate";
import { ingestDocuments, relink } from "@/engine/ingest";
import { ProviderError, safeFetch } from "@/providers/http";
import { parseFeed } from "@/providers/parse";
import { cancelIntent, closePosition, openPaper } from "@/engine/journal";
import { snapshot } from "@/engine/market";
import { acquire, release } from "@/runner/lease";
import { ADAPTERS, HOLDER, tick } from "@/runner/tick";
import { requireOwnerAction, signIn, signOut } from "./auth";
import { ready, type Db } from "./db";
import { env } from "./env";
import { brief } from "@/runner/analyst";
import { modelReady, readQuestion } from "./local-model";
import { appNow } from "./queries";
import { loadTrials } from "./trials";

export interface Result {
  ok?: string;
  error?: string;
  detail?: string[];
}
const text = (f: FormData, k: string, max = 2000) =>
    String(f.get(k) ?? "")
      .trim()
      .slice(0, max),
  id = z.string().regex(/^\d{1,18}$/),
  done = (ok: string): Result => {
    revalidatePath("/", "layout");
    return { ok };
  };
const httpUrl = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
};
async function owner(): Promise<{ sql: Db; now: Date }> {
  await requireOwnerAction();
  const sql = await ready();
  return { sql, now: await appNow(sql) };
}
const audit = (sql: Db, action: string, detail: object = {}) =>
  sql`insert into desk.audit_log (actor, action, detail) values ('owner', ${action}, ${sql.json(detail as never)})`;

export async function login(_: Result, f: FormData): Promise<Result> {
  const r = await signIn(String(f.get("password") ?? ""));
  if (r === "ok") redirect("/");
  return {
    error:
      r === "limited"
        ? "Too many attempts. Try again in 15 minutes."
        : r === "unconfigured"
          ? "Sign-in is not set up yet. Run pnpm setup:owner."
          : "That password is not right.",
  };
}
export async function logout() {
  await requireOwnerAction();
  await signOut();
  redirect("/login");
}

export async function demoControl(_: Result, f: FormData): Promise<Result> {
  const { sql } = await owner();
  if (env().APP_MODE !== "demo") return { error: "Only available in the demo" };
  const what = z.enum(["play", "pause", "event", "session", "reset"]).parse(text(f, "do"));
  if (what === "play" || what === "pause") {
    await sql`update desk.sim_clock set playing = ${what === "play"} where id = 1`;
    return done(what === "play" ? "Playing: one second is one minute" : "Paused");
  }
  if (!(await acquire(sql, "runner", HOLDER, 90))) return { error: "The simulation is busy. Try again in a moment." };
  try {
    if (what === "reset") await resetDemo(sql);
    else await advanceTo(sql, what === "event" ? await nextEventAt(sql) : await nextSessionAt(sql));
  } finally {
    await release(sql, "runner", HOLDER);
  }
  return done(what === "reset" ? "Demo reset" : "Clock advanced");
}
export async function paperOpen(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    cfg = await currentConfig(sql, now),
    r = await openPaper(sql, id.parse(text(f, "event")), await snapshot(sql, now, cfg.params), cfg);
  if ("reject" in r) return { error: r.reject };
  await audit(sql, "paper intent created", { positionId: r.positionId });
  revalidatePath("/", "layout");
  redirect("/position");
}
export async function paperCancel(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner();
  return (await cancelIntent(sql, id.parse(text(f, "position")), "Cancelled by you", now)) ? done("Cancelled") : { error: "It is no longer pending" };
}
export async function paperClose(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    pid = id.parse(text(f, "position")),
    cfg = await currentConfig(sql, now),
    s = await snapshot(sql, now, cfg.params),
    [p] = await sql<
      { instrument_id: string; kind: string; entry_at: Date }[]
    >`select instrument_id, kind, entry_at from desk.positions where id = ${pid} and account_id = 'owner' and status in ('open','exit_pending')`,
    m = p && s.items.get(p.instrument_id),
    q = m?.quote;
  if (!p || p.kind === "manual") return { error: "No open paper position" };
  if (s.state.phase !== "open" || m?.halted || !q?.bid || !q.ask || q.ask <= q.bid || (+now - +q.at) / 1000 > cfg.params.quoteMaxAgeS)
    return { error: "No fresh price to exit at right now" };
  return (await closePosition(
    sql,
    pid,
    "owner",
    q.bid * splitFactor(s.splits, p.instrument_id, etDate(p.entry_at), p.entry_at, etDate(now)),
    q.at,
    cfg.params,
    text(f, "note") || null,
  ))
    ? done("Position closed")
    : { error: "A later price is needed before this can close" };
}
export async function manualOpen(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    v = z
      .object({
        symbol: z.string().regex(/^[A-Za-z.]{1,10}$/),
        price: z.coerce.number().positive().max(1e6),
        shares: z.coerce.number().int().positive().max(1e7),
        day: z.iso.date(),
        time: z.string().regex(/^\d{2}:\d{2}$/),
        stop: z.coerce.number().min(0),
        thesis: z.string().min(3),
      })
      .safeParse(Object.fromEntries(["symbol", "price", "shares", "day", "time", "stop", "thesis"].map((k) => [k, text(f, k)])));
  if (!v.success) return { error: `Check ${v.error.issues.map((i) => i.path[0]).join(", ")}` };
  const at = etInstant(v.data.day, +v.data.time.slice(0, 2), +v.data.time.slice(3));
  if (at > now) return { error: "Entry time is in the future" };
  const ins = (await instrumentIds(sql, [v.data.symbol.toUpperCase()])).get(v.data.symbol.toUpperCase());
  if (!ins) return { error: "Unknown symbol" };
  try {
    await sql`insert into desk.positions (account_id, instrument_id, kind, status, plan, thesis, shares, entry_price, entry_at, created_at) values ('owner', ${ins}, 'manual', 'open', ${sql.json(v.data.stop ? { stop: v.data.stop } : {})}, ${v.data.thesis}, ${v.data.shares}, ${v.data.price}, ${at}, ${now})`;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return { error: "Close the current position first" };
    throw e;
  }
  return done("Position recorded");
}
export async function manualClose(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    price = z.coerce.number().positive().safeParse(text(f, "price"));
  if (!price.success) return { error: "Enter the exit price" };
  const [r] =
    await sql`update desk.positions set status = 'closed', exit_price = ${price.data}, exit_at = ${now}, exit_reason = 'recorded by you', exit_note = ${text(f, "note") || null}, realized = (${price.data} - entry_price) * shares where id = ${id.parse(text(f, "position"))} and kind = 'manual' and status = 'open' returning id`;
  return r ? done("Exit recorded") : { error: "No open manual position" };
}
export async function reviewNote(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    pid = id.parse(text(f, "position")),
    note = text(f, "note");
  if (!note) return { error: "Write a note first" };
  await sql`insert into desk.position_reviews (position_id, kind, state, reasons, note, at, dedupe_key) select id, 'note', risk_state, '[]', ${note}, ${now}, ${`note:${pid}:${crypto.randomUUID()}`} from desk.positions where id = ${pid} and account_id = 'owner'`;
  return done("Saved");
}
export async function watch(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    ins = text(f, "instrument", 60),
    on = text(f, "on") === "1";
  await sql`insert into desk.watchlist (instrument_id, bucket, reason, pinned, added_at) values (${ins}, 'pinned', 'Pinned by you', ${on}, ${now}) on conflict (instrument_id) do update set pinned = excluded.pinned`;
  return done(on ? "Watching" : "Unpinned");
}
export async function alertMove(_: Result, f: FormData): Promise<Result> {
  const { sql } = await owner(),
    v = text(f, "move"),
    n = v === "" ? null : Number(v);
  if (n !== null && !(n > 0 && n <= 100)) return { error: "Enter a percentage from 0 to 100" };
  await sql`update desk.watchlist set alert_move = ${n === null ? null : n / 100} where instrument_id = ${text(f, "instrument", 60)}`;
  return done("Alert saved");
}
export async function ack(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    a = text(f, "alert");
  await sql`update desk.alerts set acked_at = ${now} where acked_at is null and (${a === "all"} or id = ${a === "all" ? 0 : id.parse(a)})`;
  return done("Done");
}
export async function runSearch(f: FormData) {
  const { now } = await owner(),
    q = text(f, "q", 200),
    r = parseQuery(q, etDate(now)),
    helped = r.unrecognized.length && modelReady(env()) ? await readQuestion(env(), q, etDate(now)) : null;
  if (helped) redirect(`/search?f=${encodeFilter(helped)}&m=1`);
  redirect(`/search?f=${encodeFilter(r.filter)}${r.unrecognized.length ? `&u=${encodeURIComponent(r.unrecognized.join("; "))}` : ""}`);
}
export async function applyFilter(f: FormData) {
  await owner();
  const arr = (k: string) => {
      const v = f.getAll(k).map(String).filter(Boolean);
      return v.length ? v : undefined;
    },
    pct = (k: string) => (text(f, k) === "" ? undefined : Number(text(f, k)) / 100);
  const r = filterSchema.safeParse({
    text: text(f, "text", 200) || undefined,
    stage: arr("stage"),
    family: arr("family"),
    state: arr("state"),
    sector: arr("sector"),
    tier: arr("tier"),
    relation: arr("relation"),
    since: text(f, "since") || undefined,
    until: text(f, "until") || undefined,
    maxMove: pct("maxMove"),
    minRoom: pct("minRoom"),
  });
  redirect(r.success ? `/search?f=${encodeFilter(r.data)}` : "/search?u=One%20of%20the%20filters%20was%20not%20valid");
}
export async function saveSearch(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    name = text(f, "name", 80),
    filter = filterSchema.safeParse(JSON.parse(text(f, "filter", 4000) || "{}"));
  if (!name || !filter.success) return { error: "Give it a name" };
  await sql`insert into desk.saved_searches (name, filter, created_at) values (${name}, ${sql.json(filter.data as never)}, ${now}) on conflict (name) do update set filter = excluded.filter`;
  return done("Search saved");
}
export async function deleteSearch(_: Result, f: FormData): Promise<Result> {
  const { sql } = await owner();
  await sql`delete from desk.saved_searches where id = ${id.parse(text(f, "id"))}`;
  return done("Removed");
}
export async function annotate(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    kind = z.enum(["note", "challenge", "link", "revisit"]).parse(text(f, "kind")),
    body = text(f, "body"),
    raw = text(f, "url"),
    url = raw ? httpUrl(raw) : null;
  if (!body) return { error: "Write something first" };
  if (raw && !url) return { error: "That link is not valid" };
  await sql`insert into desk.annotations (event_id, kind, body, url, at) values (${id.parse(text(f, "event"))}, ${kind}, ${body}, ${url}, ${now})`;
  return done("Saved. The original decision is unchanged.");
}
/** The link is stored, never fetched. */
export async function addEvidence(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    symbol = text(f, "symbol", 10).toUpperCase(),
    title = text(f, "title", 300),
    url = httpUrl(text(f, "url")),
    day = text(f, "day"),
    time = text(f, "time");
  if (!title || !url) return { error: "A headline and a public link are needed" };
  const [i] = await sql<{ issuer_id: string }[]>`select issuer_id from desk.instruments where symbol = ${symbol} and valid_to is null`;
  if (!i) return { error: "Unknown symbol" };
  await sql`insert into desk.sources (id, connector, name, tier) values ('manual', 'manual', 'Added by you', 'owner') on conflict do nothing`;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) && /^\d{2}:\d{2}$/.test(time) ? etInstant(day, +time.slice(0, 2), +time.slice(3)) : null;
  if (at && at > now) return { error: "Publication time is in the future" };
  const r = await ingestDocuments(
      sql,
      "manual",
      [
        {
          externalId: sha(url).slice(0, 24),
          title,
          excerpt: text(f, "notes", 1000),
          url,
          issuerIds: [i.issuer_id],
          subject: sha(url).slice(0, 16),
          publishedAt: at,
          publishedDate: at ? null : day || null,
          tz: at ? "America/New_York" : null,
        },
      ],
      now,
    ),
    cfg = await currentConfig(sql, now);
  if (r.events[0]) {
    await evaluateEvent(sql, r.events[0], await snapshot(sql, now, cfg.params), cfg);
  }
  return done(r.added ? "Added as an unverified lead" : "Already recorded");
}
export async function addCalendar(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    symbol = text(f, "symbol", 10).toUpperCase(),
    title = text(f, "title", 200),
    day = text(f, "day"),
    url = httpUrl(text(f, "url"));
  if (!title || !z.iso.date().safeParse(day).success || !url) return { error: "Title, date and source link are needed" };
  const [i] = await sql<{ issuer_id: string }[]>`select issuer_id from desk.instruments where symbol = ${symbol} and valid_to is null`;
  if (!i) return { error: "Unknown symbol" };
  await sql`insert into desk.calendar_events (issuer_id, kind, title, on_date, projected, binary_risk, source_url, added_by, available_at) values (${i.issuer_id}, 'owner', ${title}, ${day}, ${f.get("projected") === "on"}, ${f.get("binary") === "on"}, ${url}, 'owner', ${now}) on conflict do nothing`;
  return done("Added to the calendar");
}
/** The owner adds a sourced link by hand. It runs from the other company to this one: news there may matter here. */
export async function addRelationship(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    symbol = text(f, "symbol", 10).toUpperCase(),
    kind = z.enum(["customer", "supplier", "competitor", "owner", "industry"]).parse(text(f, "kind")),
    why = text(f, "why", 300),
    day = text(f, "day"),
    url = httpUrl(text(f, "url")),
    here = text(f, "issuer", 120);
  if (!why || !url || !z.iso.date().safeParse(day).success || day > etDate(now))
    return { error: "A reason, a source link and the date it was stated are needed" };
  const [i] = await sql<{ issuer_id: string }[]>`select issuer_id from desk.instruments where symbol = ${symbol} and valid_to is null`,
    [h] = await sql`select 1 from desk.issuers where id = ${here}`;
  if (!i || !h) return { error: "Unknown symbol" };
  if (i.issuer_id === here) return { error: "That is this company" };
  // The form asks what the other company is to this one. The stored link says what this one is to the other.
  const turned = kind === "customer" ? "supplier" : kind === "supplier" ? "customer" : kind;
  await sql`insert into desk.relationships (from_issuer, to_issuer, kind, mechanism, effect, source_url, stated_on, status, reviewed_at, available_at)
    values (${i.issuer_id}, ${here}, ${turned}, ${why}, ${["customer", "supplier"].includes(kind) ? "same" : "unclear"}, ${url}, ${day}, 'verified', ${now}, ${now})
    on conflict (from_issuer, to_issuer, kind) do update set mechanism = excluded.mechanism, source_url = excluded.source_url, stated_on = excluded.stated_on, status = 'verified', reviewed_at = excluded.reviewed_at`;
  return done("Link added");
}
export async function relationship(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    status = z.enum(["verified", "disputed", "stale", "rejected"]).parse(text(f, "status"));
  try {
    await sql`update desk.relationships set status = ${status}, reviewed_at = ${now} where id = ${id.parse(text(f, "id"))}`;
  } catch {
    return { error: "A verified link needs a source" };
  }
  return done("Updated");
}
export async function saveParams(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    cur = await currentConfig(sql, now),
    reason = text(f, "reason", 300);
  if (!reason) return { error: "Say why, so the change can be judged later" };
  const next = paramsSchema.safeParse(
    Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, f.has(k) ? Number(f.get(k)) : cur.params[k as keyof typeof cur.params]])),
  );
  if (!next.success) return { error: `Check ${next.error.issues.map((i) => i.path[0]).join(", ")}` };
  if (JSON.stringify(next.data) === JSON.stringify(cur.params)) return { error: "Nothing changed" };
  const running = (await loadTrials(sql, now)).find((t) => t.status === "sealed");
  if (running && f.get("cut") !== "on")
    return { error: `Version ${running.id} is being tested until ${dateTime(running.to)}. Tick the box to end that test without a result` };
  const c = await saveConfig(sql, next.data, reason, now);
  await audit(sql, "thresholds changed", { configId: c.id, reason });
  return done("Saved. New decisions start a separate cohort.");
}
export async function connectorControl(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    cid = text(f, "id", 40),
    what = z.enum(["pause", "resume", "test"]).parse(text(f, "do"));
  if (what !== "test") {
    await sql`update desk.connectors set paused = ${what === "pause"} where id = ${cid}`;
    await audit(sql, `connector ${what}`, { cid });
    return done(what === "pause" ? "Paused" : "Resumed");
  }
  if (env().APP_MODE === "demo") return { error: "The demo makes no outbound requests" };
  if (!ADAPTERS.some((a) => a.id === cid)) return { error: "This source is checked by the worker" };
  const [c] = await sql<{ last_attempt: Date | null }[]>`select last_attempt from desk.connectors where id = ${cid}`;
  if (c?.last_attempt && +now - +c.last_attempt < 60_000) return { error: "Checked less than a minute ago" };
  const r = await tick(sql, { now, deadline: Date.now() + 40_000, env: env(), only: [cid], force: true, holder: `web:${crypto.randomUUID()}` });
  revalidatePath("/settings");
  return r.skipped
    ? { error: r.skipped }
    : r.ran[cid]?.startsWith("failed")
      ? { error: `Failed: ${r.ran[cid]!.slice(7)}` }
      : r.ran[cid]
        ? { ok: `Result: ${r.ran[cid]}` }
        : { error: "Not run. A key is missing or it is paused" };
}
export async function importCsv(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    file = f.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose a CSV file" };
  if (file.size > 5_000_000) return { error: "The file is over 5 MB" };
  const body = await file.text(),
    v = validateBars(body, etDate(now)),
    summary = [
      `${v.rows.length} valid rows, ${v.symbols.length} symbols`,
      v.from ? `Eastern-time sessions ${v.from} to ${v.to}` : "",
      ...v.warnings.slice(0, 10),
    ].filter(Boolean);
  if (v.errors.length) return { error: "Nothing was imported", detail: v.errors };
  const ids = await instrumentIds(sql, v.symbols),
    unknown = v.symbols.filter((s) => !ids.has(s));
  if (unknown.length) return { error: "Nothing was imported", detail: [`Unknown symbols: ${unknown.slice(0, 20).join(", ")}`] };
  if (text(f, "do") !== "import") return { ok: "Preview only. Nothing was stored.", detail: summary };
  const added = await sql.begin(async (tx) => {
    const [b] =
      await tx`insert into desk.import_batches (kind, content_hash, rows, at) values ('bars', ${sha(body)}, ${v.rows.length}, ${now}) on conflict do nothing returning id`;
    if (!b) return false;
    for (let i = 0; i < v.rows.length; i += 2000)
      await tx`insert into desk.daily_bars ${tx(v.rows.slice(i, i + 2000).map(({ symbol, ...r }) => ({ ...r, feed: `import-${r.feed}`, instrument_id: ids.get(symbol)!, available_at: now, imported: true })))} on conflict do nothing`;
    return true;
  });
  return added ? { ...done("Imported for exploration only"), detail: summary } : { ok: "This file was already imported" };
}
export async function preferences(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    v = {
      quietFrom: text(f, "quietFrom", 5),
      quietTo: text(f, "quietTo", 5),
      urgentAlways: f.get("urgentAlways") === "on",
      browser: f.get("browser") === "on",
    };
  await sql`insert into desk.settings values ('notifications', ${sql.json(v)}, ${now}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
  return done("Saved");
}

async function issuerOf(sql: Db, symbol: string) {
  return (await sql<{ issuer_id: string; id: string }[]>`select issuer_id, id from desk.instruments where symbol = ${symbol} and valid_to is null`)[0];
}
/** Moves one document to the right company. Earlier decisions stay as they were. */
export async function correctCompany(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    doc = id.parse(text(f, "document")),
    symbol = text(f, "symbol", 10).toUpperCase(),
    event = text(f, "event"),
    from = text(f, "from", 80) || null,
    to = await issuerOf(sql, symbol);
  if (!to) return { error: "Unknown symbol" };
  if (to.issuer_id === from) return { error: "It is already linked to that company" };
  const made = await relink(sql, doc, from, to.issuer_id, now);
  if (event)
    await sql`insert into desk.annotations (event_id, kind, body, at) values (${id.parse(event)}, 'mapping', ${`Evidence moved to ${symbol}`}, ${now})`;
  await audit(sql, "company corrected", { document: doc, symbol });
  const cfg = await currentConfig(sql, now),
    s = await snapshot(sql, now, cfg.params);
  for (const e of [made, event]) if (e) await evaluateEvent(sql, e, s, cfg);
  return done(`Moved to ${symbol}. Past decisions are unchanged.`);
}
export async function reviewMatch(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    doc = id.parse(text(f, "document")),
    issuer = text(f, "issuer", 80);
  if (z.enum(["link", "reject"]).parse(text(f, "do")) === "reject") {
    await sql`update desk.document_issuers set status = 'rejected' where document_id = ${doc} and issuer_id = ${issuer} and status = 'quarantined'`;
    return done("Not a match");
  }
  const made = await relink(sql, doc, null, issuer, now),
    cfg = await currentConfig(sql, now);
  if (made) await evaluateEvent(sql, made, await snapshot(sql, now, cfg.params), cfg);
  return done("Linked");
}
export async function typeException(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    type = z.enum(["common", "adr", "fund", "unit", "warrant", "preferred", "right", "note", "unknown"]).parse(text(f, "type")),
    note = text(f, "note", 300),
    i = await issuerOf(sql, text(f, "symbol", 10).toUpperCase());
  if (!i) return { error: "Unknown symbol" };
  if (!note) return { error: "Say what you checked" };
  await sql.begin(async (tx) => {
    await tx`insert into desk.type_exceptions values (${i.id}, ${type}, ${note}, ${now}) on conflict (instrument_id) do update set security_type = excluded.security_type, note = excluded.note, reviewed_at = excluded.reviewed_at`;
    await tx`update desk.instruments set security_type = ${type} where id = ${i.id}`;
  });
  await audit(sql, "security type reviewed", { instrument: i.id, type });
  return done("Saved. It applies from the next eligibility check.");
}
/** Reads the feed once to prove it works, then adds it to the regular checks. */
export async function addFeed(_: Result, f: FormData): Promise<Result> {
  const { sql } = await owner(),
    name = text(f, "name", 80),
    url = httpUrl(text(f, "url")),
    symbol = text(f, "symbol", 10).toUpperCase(),
    official = f.get("official") === "on";
  if (!name || !url?.startsWith("https://")) return { error: "A name and an https address are needed" };
  if (env().APP_MODE === "demo") return { error: "The demo makes no outbound requests" };
  const issuer = symbol ? await issuerOf(sql, symbol) : null;
  if (symbol && !issuer) return { error: "Unknown symbol" };
  try {
    if (!parseFeed((await safeFetch(url, { approved: [url], timeoutMs: 15_000 })).body).length)
      return { error: "The feed has no entries, so it cannot be checked" };
  } catch (e) {
    return { error: `Not added: ${e instanceof ProviderError ? e.message : "the feed could not be read"}` };
  }
  await sql`insert into desk.sources ${sql([{ id: `feed:own:${sha(url).slice(0, 12)}`, connector: "announcements", name, tier: official ? "primary" : "accountable", url, industry: text(f, "industry", 40) || null, added_by: "owner", issuer_id: issuer?.issuer_id ?? null }])} on conflict (id) do update set enabled = true, name = excluded.name, tier = excluded.tier, issuer_id = excluded.issuer_id`;
  await audit(sql, "feed added", { name });
  return done("Feed added");
}
export async function removeFeed(_: Result, f: FormData): Promise<Result> {
  const { sql } = await owner();
  await sql`update desk.sources set enabled = false where id = ${text(f, "id", 80)} and added_by = 'owner'`;
  return done("Feed stopped. What it already supplied is kept.");
}
export async function importEvents(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    file = f.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose a CSV file" };
  if (file.size > 1_000_000) return { error: "The file is over 1 MB" };
  const v = validateEvents(await file.text(), now);
  if (v.errors.length) return { error: "Nothing was imported", detail: v.errors };
  const ids = new Map(
      (
        await sql<
          { symbol: string; issuer_id: string }[]
        >`select symbol, issuer_id from desk.instruments where valid_to is null and symbol = any(${v.rows.map((r) => r.symbol)})`
      ).map((r) => [r.symbol, r.issuer_id]),
    ),
    unknown = [...new Set(v.rows.map((r) => r.symbol).filter((x) => !ids.has(x)))];
  if (unknown.length) return { error: "Nothing was imported", detail: [`Unknown symbols: ${unknown.slice(0, 20).join(", ")}`] };
  if (text(f, "do") !== "import") return { ok: "Preview only. Nothing was stored.", detail: [`${v.rows.length} valid rows`] };
  await sql`insert into desk.sources (id, connector, name, tier) values ('manual', 'manual', 'Added by you', 'owner') on conflict do nothing`;
  const r = await ingestDocuments(
      sql,
      "manual",
      v.rows.map((e) => ({
        externalId: sha(e.url).slice(0, 24),
        title: e.headline,
        excerpt: e.notes,
        url: e.url,
        issuerIds: [ids.get(e.symbol)!],
        subject: sha(e.url).slice(0, 16),
        publishedAt: e.publishedAt,
        publishedDate: e.publishedDate,
        tz: e.publishedAt ? "UTC" : null,
      })),
      now,
    ),
    cfg = await currentConfig(sql, now),
    s = await snapshot(sql, now, cfg.params);
  for (const e of r.events) await evaluateEvent(sql, e, s, cfg);
  return done(`${r.added} added as unverified leads, ${r.unchanged} already recorded`);
}
/** One stock's prices and halts now, plus one paired X and Reddit lookup if the allowance permits. */
export async function refreshEvent(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    event = id.parse(text(f, "event"));
  if (env().APP_MODE === "demo") return { error: "Demo prices move only with the demo clock" };
  const [e] = await sql<
    { symbol: string; last: Date | null }[]
  >`select i.symbol, (select max(last_attempt) from desk.connectors where id in ('alpaca_quotes','halts')) last from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id and i.valid_to is null where e.id = ${event} order by i.security_type = 'common' desc, i.symbol limit 1`;
  if (!e) return { error: "Unknown event" };
  if (e.last && +now - +e.last < 60_000) return { error: "Prices were checked less than a minute ago" };
  await sql`insert into desk.jobs (dedupe_key, kind, payload, priority, run_after) values (${`refresh:${event}:${etDate(now)}`}, 'recheck', ${sql.json({ eventId: event })}, 0, ${now}) on conflict do nothing`;
  const r = await tick(sql, {
    now,
    deadline: Date.now() + 40_000,
    env: env(),
    only: ["halts", "alpaca_quotes", "adanos"],
    force: true,
    symbols: [e.symbol],
    holder: `web:${crypto.randomUUID()}`,
  });
  if (r.skipped) return { error: r.skipped };
  const parts = Object.entries(r.ran).map(
    ([k, v]) => `${k.replace("alpaca_quotes", "prices").replace("adanos", "X and Reddit")}: ${v.replace("failed:", "failed, ")}`,
  );
  return r.ran.alpaca_quotes ? done(parts.join("; ")) : { error: "Prices are not connected", detail: parts };
}
/** Asks the worker for a local analysis and returns at once. The page never waits for the model. */
export async function requestAnalysis(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    e = env(),
    event = id.parse(text(f, "event"));
  if (!modelReady(e)) return { error: "No local model is set up" };
  const b = await brief(sql, String(event), now);
  if (!b) return { error: "There is no document to read yet" };
  await sql`insert into desk.jobs (dedupe_key, kind, payload, priority, run_after) values (${`analysis:${event}:${b.hash}`}, 'analysis', ${sql.json({ eventId: String(event) })}, 1, ${now}) on conflict (dedupe_key) do update set status = 'queued', run_after = excluded.run_after where jobs.status in ('done','failed')`;
  return done("Queued. The worker writes it in the background, usually within a few minutes");
}
const didOf = z.object({ did: z.string().regex(/^did:(plc|web):[\w.:%-]{1,200}$/) });
/** Looks up the permanent ID once, so a renamed account stays the same account. No login is used. */
export async function addAccount(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    handle = text(f, "handle", 253).replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(handle)) return { error: "Enter a full handle, such as name.bsky.social" };
  if (env().APP_MODE === "demo") return { error: "The demo makes no outbound requests" };
  let did: string;
  try {
    did = didOf.parse(
      JSON.parse(
        (await safeFetch(`https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`, { timeoutMs: 10_000 }))
          .body,
      ),
    ).did;
  } catch {
    return { error: "Bluesky does not know that handle" };
  }
  const [cur] = await sql<{ value: { did: string; handle: string }[] }[]>`select value from desk.settings where key = 'bluesky_accounts'`,
    next = [...(cur?.value ?? []).filter((a) => a.did !== did), { did, handle }];
  if (next.length > 50) return { error: "50 accounts is the limit" };
  await sql`insert into desk.settings values ('bluesky_accounts', ${sql.json(next)}, ${now}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
  return done(`Added ${handle}. The worker follows it within a minute`);
}
export async function removeAccount(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    did = text(f, "did", 220);
  await sql`update desk.settings set value = (select coalesce(jsonb_agg(a), '[]') from jsonb_array_elements(value) a where a->>'did' <> ${did}), updated_at = ${now} where key = 'bluesky_accounts'`;
  return done("Removed");
}
/** Reading a test early is allowed, but it is recorded and the test can no longer count as unseen. */
export async function openTest(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    v = id.parse(text(f, "id"));
  await sql`insert into desk.settings values ('opened_tests', ${sql.json([v])}, ${now}) on conflict (key) do update set value = desk.settings.value || excluded.value, updated_at = excluded.updated_at`;
  await audit(sql, "test opened early", { configId: v });
  return done("Opened");
}
export async function saveSectors(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner(),
    v = f
      .getAll("sector")
      .map(String)
      .filter((x) => SECTORS.includes(x));
  await sql`insert into desk.settings values ('sectors', ${sql.json(v)}, ${now}) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
  return done("Saved. The watchlist reorders at its next refresh.");
}
export async function cancelCalendar(_: Result, f: FormData): Promise<Result> {
  const { sql, now } = await owner();
  await sql`update desk.calendar_events set cancelled_at = ${now}, cancelled_by = 'owner' where id = ${id.parse(text(f, "id"))}`;
  return done("Removed from the calendar");
}
