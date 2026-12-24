import { toCsv } from "@/domain/csv";
import { currentOwner } from "@/server/auth";
import { ready } from "@/server/db";
import { env } from "@/server/env";
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  if (!(await currentOwner())) return new Response("Unauthorized", { status: 401 });
  const { kind } = await params,
    sql = await ready(),
    json = new URL(req.url).searchParams.get("format") === "json";
  const run: Record<string, () => Promise<Record<string, unknown>[]>> = {
    trades: () =>
      sql`select ${env().APP_MODE}::text as mode, p.id, p.account_id, p.kind, i.symbol, p.status, p.shares, p.entry_price, p.entry_at, p.exit_price, p.exit_at, p.exit_reason, p.fees, p.realized, p.thesis, p.exit_note, p.config_id from desk.positions p join desk.instruments i on i.id = p.instrument_id order by p.id`,
    outcomes: () =>
      sql`select ${env().APP_MODE}::text as mode, o.id, o.cohort, i.symbol, e.title, o.family, o.relation, o.source_tier, o.decided_at, o.decision_state, o.reject_reason, o.anchor_at, o.anchor_price, o.horizons, o.mfe, o.mae, o.status from desk.outcomes o join desk.instruments i on i.id = o.instrument_id left join desk.events e on e.id = o.event_id order by o.id`,
    decisions: () =>
      sql`select ${env().APP_MODE}::text as mode, d.id, i.symbol, d.event_id, d.decided_at, d.state, d.catalyst_score, d.catalyst_coverage, d.opportunity_score, d.opportunity_coverage, d.blockers, d.plan, d.config_id, d.formula_version from desk.decisions d join desk.instruments i on i.id = d.instrument_id order by d.id desc limit 20000`,
  };
  if (!Object.hasOwn(run, kind)) return new Response("Not found", { status: 404 });
  const rows = [...(await run[kind]!())],
    name = `catalyst-${env().APP_MODE}-${kind}`;
  return json
    ? Response.json(rows, { headers: { "content-disposition": `attachment; filename="${name}.json"` } })
    : new Response(toCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"` } });
}
