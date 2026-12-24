import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { verify } from "@node-rs/argon2";
import { getIronSession, type SessionOptions } from "iron-session";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { ready } from "./db";
import { decodeHash, env } from "./env";

const TTL_S = 12 * 3600;
/** Named by mode, so demo and research can be open at once on neighbouring ports. */
const cookieName = () => `catalyst_${env().APP_MODE}_session`;
function options(): SessionOptions {
  const e = env();
  if (!e.SESSION_SECRET || !e.OWNER_PASSWORD_HASH) throw new Error("Sign-in is not configured. Run pnpm setup:owner");
  return {
    password: e.SESSION_SECRET,
    cookieName: cookieName(),
    ttl: TTL_S,
    cookieOptions: { httpOnly: true, sameSite: "strict", secure: e.APP_ORIGIN.startsWith("https:"), path: "/" },
  };
}
export const configured = () => {
  const e = env();
  return Boolean(e.SESSION_SECRET && e.OWNER_PASSWORD_HASH && e.DATABASE_URL);
};
const session = async () => getIronSession<{ id?: string }>(await cookies(), options());
const digest = (id: string) => createHash("sha256").update(id).digest("hex");

/** The cookie alone is not enough: the matching server record must still be live. */
export async function currentOwner(): Promise<boolean> {
  if (!configured()) return false;
  const s = await session();
  if (!s.id) return false;
  const sql = await ready(),
    [r] = await sql`select 1 from desk.auth_sessions where id = ${digest(s.id)} and revoked_at is null and expires_at > now()`;
  return Boolean(r);
}
export async function requireOwner() {
  if (!(await currentOwner())) redirect("/login");
}
export const sameOrigin = (origin: string | null, site: string | null) =>
  origin === new URL(env().APP_ORIGIN).origin && (site === null || site === "same-origin");
/** Every mutation goes through here: exact origin first, then a live session. */
export async function requireOwnerAction() {
  const h = await headers();
  if (!sameOrigin(h.get("origin"), h.get("sec-fetch-site"))) throw new Error("Request refused");
  await requireOwner();
}
export async function signIn(password: string): Promise<"ok" | "wrong" | "limited" | "unconfigured"> {
  const h = await headers();
  if (!sameOrigin(h.get("origin"), h.get("sec-fetch-site"))) return "wrong";
  if (!configured()) return "unconfigured";
  const sql = await ready();
  // One owner, one bucket: changing address or headers does not buy more guesses.
  const allowed = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(727402)`;
    await tx`delete from desk.login_attempts where at < now() - interval '1 day'`;
    const [r] = await tx<{ n: number }[]>`select count(*)::int n from desk.login_attempts where bucket = 'owner' and at > now() - interval '15 minutes'`;
    if (r!.n >= 8) return false;
    await tx`insert into desk.login_attempts (bucket) values ('owner')`;
    return true;
  });
  if (!allowed) return "limited";
  const good = password.length <= 256 && (await verify(decodeHash(env().OWNER_PASSWORD_HASH!), password).catch(() => false));
  if (!good) return "wrong";
  const s = await session();
  if (s.id) await sql`update desk.auth_sessions set revoked_at = now() where id = ${digest(s.id)}`;
  s.id = randomBytes(32).toString("base64url");
  await sql`insert into desk.auth_sessions (id, expires_at) values (${digest(s.id)}, now() + make_interval(secs => ${TTL_S}))`;
  await sql`delete from desk.login_attempts where bucket = 'owner'`;
  await sql`insert into desk.audit_log (actor, action) values ('owner', 'signed in')`;
  await s.save();
  return "ok";
}
export async function signOut() {
  const s = await session();
  if (s.id) {
    const sql = await ready();
    await sql`update desk.auth_sessions set revoked_at = now() where id = ${digest(s.id)}`;
  }
  s.destroy();
}
