import { currentOwner } from "@/server/auth";
import { ready } from "@/server/db";
import { recordVisit, shell } from "@/server/queries";
export const dynamic = "force-dynamic";
/** Lets an open page notice change without reloading everything. */
export async function GET() {
  if (!(await currentOwner())) return new Response("Unauthorized", { status: 401 });
  const s = await shell(),
    sql = await ready();
  await recordVisit(sql, s.now);
  const [v] = await sql<
    { v: string }[]
  >`select concat((select max(id) from desk.decisions), '-', (select max(last_at) from desk.alerts), '-', (select max(id) from desk.position_reviews), '-', (select string_agg(status || risk_state, '') from desk.positions where account_id = 'owner' and status in ('pending','open','exit_pending'))) v`;
  const alerts = await sql<
      { id: string; title: string; severity: string }[]
    >`select id, title, severity from desk.alerts where acked_at is null order by id desc limit 5`,
    [n] = await sql`select value from desk.settings where key = 'notifications'`;
  return Response.json({
    now: s.now,
    phase: s.phase,
    unread: s.unread,
    playing: s.playing,
    version: s.mode === "demo" ? `${v!.v}-${+s.now}` : v!.v,
    alerts,
    mode: s.mode,
    notifications: n?.value ?? null,
  });
}
