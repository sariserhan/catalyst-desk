import { marketBlockers } from "@/domain/decide";
import type { Params } from "@/domain/config";
import { buildPlan } from "@/domain/plan";
import { etDate, etInstant } from "@/domain/time";
import type { Db } from "@/server/db";
import { baselinesFor, binariesInHold, view, type InstrumentMarket, type Snapshot } from "./market";
import { equityOf } from "./evaluate";
import { openIntent } from "./journal";

export const POLICIES = ["price_volume", "rumor", "confirmed", "combined"] as const;
export type Policy = (typeof POLICIES)[number];
interface Trigger {
  m: InstrumentMarket;
  eventId: string | null;
  publicAt: Date | null;
  order: number;
}

export async function ensureAccounts(sql: Db, p: Params) {
  await sql`insert into desk.accounts ${sql([{ id: "owner", kind: "owner", start_balance: p.startingBalance, cash: p.startingBalance }, ...POLICIES.map((x) => ({ id: `shadow:${x}`, kind: "shadow", start_balance: p.startingBalance, cash: p.startingBalance }))])} on conflict do nothing`;
}
/** Same clock, universe, sizing and risk checks for each arm. Only the trigger differs. */
export async function runShadow(sql: Db, s: Snapshot, cfg: { id: string; params: Params }, candidates: Set<string>) {
  if (s.state.phase !== "open") return;
  const events = await sql<
    {
      id: string;
      instrument_id: string;
      stage: string;
      direction: string;
      first_public_at: Date | null;
      first_detected_at: Date;
      unconfirmed: boolean;
      primary: boolean;
    }[]
  >`
    select e.id, i.id instrument_id, e.stage, e.direction, e.first_public_at, e.first_detected_at, exists (select 1 from desk.claims c where c.event_id = e.id and c.stage in ('unverified','reported') and c.available_at <= ${s.now}) unconfirmed,
      exists (select 1 from desk.claims c join desk.documents d on d.id = c.document_id join desk.sources o on o.id = d.source_id where c.event_id = e.id and c.stage = 'confirmed' and o.tier = 'primary' and c.available_at <= ${s.now}) as primary
    from desk.events e join desk.instruments i on i.issuer_id = e.issuer_id and i.security_type in ('common','adr') and i.valid_to is null where e.first_detected_at <= ${s.now} and e.last_material_at > ${new Date(+s.now - 5 * 86_400_000)} and e.relation = 'direct'`;
  const of = (e: (typeof events)[number]): Trigger[] => {
    const m = s.items.get(e.instrument_id);
    return m ? [{ m, eventId: e.id, publicAt: e.first_public_at, order: +e.first_detected_at }] : [];
  };
  const triggers: Record<Policy, Trigger[]> = {
    price_volume: [...s.items.values()]
      .filter(
        (m) =>
          m.eligible &&
          (m.dayMove ?? 0) > 0 &&
          (m.relVolume ?? 0) >= 2 &&
          m.instrument.sector !== null &&
          s.sectorMove.has(m.instrument.sector) &&
          m.dayMove! > s.sectorMove.get(m.instrument.sector)!,
      )
      .map((m) => ({ m, eventId: null, publicAt: null, order: -m.relVolume! })),
    rumor: events.filter((e) => ["unverified", "reported"].includes(e.stage) && e.unconfirmed && e.direction !== "negative").flatMap(of),
    confirmed: events.filter((e) => e.stage === "confirmed" && e.direction === "positive" && e.primary).flatMap(of),
    combined: events.filter((e) => candidates.has(e.id)).flatMap(of),
  };
  const seen = new Set(
    (
      await sql<
        { k: string }[]
      >`select policy || '|' || instrument_id || '|' || coalesce(event_id, 0) || '|' || action || '|' || reason k from desk.shadow_observations where at >= ${etInstant(etDate(s.now), 0)}`
    ).map((r) => r.k),
  );
  const all = Object.values(triggers).flat(),
    baselines = await baselinesFor(sql, s, [
      ...new Map(
        all.flatMap((t) =>
          t.eventId ? [[String(t.eventId), { key: String(t.eventId), instrumentId: t.m.instrument.id, publishedAt: t.publicAt }] as const] : [],
        ),
      ).values(),
    ]),
    binary = await binariesInHold(sql, s, [...new Set(all.map((t) => t.m.instrument.issuerId))], cfg.params);
  for (const policy of POLICIES) {
    const account = `shadow:${policy}`;
    let busy = false;
    for (const t of triggers[policy].sort((a, b) => a.order - b.order || a.m.instrument.id.localeCompare(b.m.instrument.id))) {
      const base = policy === "price_volume" ? t.m.priorClose : (baselines.get(String(t.eventId))?.price ?? null);
      const v = view(s, t.m, { baseline: base, binary: binary.get(t.m.instrument.issuerId) ?? null }),
        blocked = marketBlockers(v, cfg.params)[0];
      let action = "blocked",
        reason = blocked?.text.replace(/[\d.]+(?=s old|×)/, "n") ?? "",
        positionId: string | null = null;
      if (!blocked && busy) {
        action = "occupied";
        reason = "One position per policy";
      } else if (!blocked) {
        const built = t.m.n
          ? buildPlan({ ask: v.ask!, n: t.m.n, swing: t.m.swing(v.ask!), ...(await equityOf(sql, account, s)) }, cfg.params)
          : { reject: "No typical range" };
        const r =
          "reject" in built
            ? built
            : built.plan.ratio < cfg.params.minRewardRisk
              ? { reject: "Net reward/risk is too low" }
              : await openIntent(
                  sql,
                  {
                    account,
                    kind: "shadow",
                    instrumentId: t.m.instrument.id,
                    eventId: t.eventId,
                    decisionId: null,
                    plan: built.plan,
                    baseline: base,
                    thesis: policy,
                  },
                  s.now,
                  cfg,
                );
        if ("positionId" in r) {
          action = "entered";
          reason = "Trigger met";
          positionId = r.positionId;
          busy = true;
        } else {
          reason = r.reject;
          if (/already open or pending/.test(r.reject)) {
            action = "occupied";
            busy = true;
            reason = "One position per policy";
          }
        }
      }
      const key = `${policy}|${t.m.instrument.id}|${t.eventId ?? 0}|${action}|${reason}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await sql`insert into desk.shadow_observations (policy, instrument_id, event_id, at, action, reason, features, config_id, position_id) values (${policy}, ${t.m.instrument.id}, ${t.eventId}, ${s.now}, ${action}, ${reason}, ${sql.json({ priorCloseMove: t.m.dayMove, extension: v.extension, relVolume: v.relVolume, ask: v.ask } as never)}, ${cfg.id}, ${positionId}) on conflict do nothing`;
    }
  }
}
