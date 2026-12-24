import { timingSafeEqual } from "node:crypto";
import { sha } from "@/domain/identity";
import { tick } from "@/runner/tick";
import { ready } from "@/server/db";
import { env } from "@/server/env";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
function authorized(header: string | null, secret: string | undefined): boolean {
  return Boolean(secret && header && timingSafeEqual(Buffer.from(sha(header)), Buffer.from(sha(`Bearer ${secret}`))));
}
/** Inactive unless every hosted switch is on. Exits well before the platform limit. */
export async function GET(req: Request) {
  const e = env();
  if (!authorized(req.headers.get("authorization"), e.CRON_SECRET)) return new Response("Unauthorized", { status: 401 });
  if (e.APP_MODE !== "research" || e.RUNNER_MODE !== "vercel" || !e.ENABLE_HOSTED_SCHEDULE || process.env.VERCEL_ENV !== "production")
    return Response.json({ skipped: "hosted schedule is not active" }, { status: 409 });
  return Response.json(await tick(await ready(), { now: new Date(), deadline: Date.now() + 45_000, env: e, holder: `cron:${crypto.randomUUID()}` }));
}
