import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { hash } from "@node-rs/argon2";
import { advanceTo, seedDemo } from "../src/demo/sim";
import { etInstant } from "../src/domain/time";
import { applyBatch } from "../src/engine/apply";
import { encodeHash, envSchema } from "../src/server/env";
import { testDatabase } from "../tests/integration/db";
import { secret } from "./lib";
/** Runs the production build against its own disposable database and port. */
if (!existsSync(".next/BUILD_ID") || process.argv.includes("--build")) {
  if (spawnSync("node_modules/.bin/next", ["build"], { stdio: "inherit" }).status) process.exit(1);
}
const own = process.argv.slice(2).filter((a) => a !== "--build");
// Each group gets its own database and server, so they can run side by side without affecting each other.
const GROUPS = [["journey"], ["security"], ["screens", "--project=desktop"], ["screens", "--project=mobile"], ["quiet"], ["research"]];
if (!own.length) {
  const results = await Promise.all(
    GROUPS.map(
      (g) =>
        new Promise<number>((done) => {
          let out = "";
          const c = spawn("node_modules/.bin/tsx", ["scripts/e2e.ts", ...g, `--output=test-results/${g.join("").replace(/\W/g, "")}`], { env: process.env });
          c.stdout.on("data", (d) => (out += d));
          c.stderr.on("data", (d) => (out += d));
          c.on("exit", (code) => {
            console.log(`\n== ${g.join(" ")}: ${code ? "FAILED" : "passed"}\n${out}`);
            done(code ?? 1);
          });
        }),
    ),
  );
  process.exit(results.some(Boolean) ? 1 : 0);
}
const port = await new Promise<number>((r) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const p = (s.address() as { port: number }).port;
    s.close(() => r(p));
  });
});
const mode = own[0] === "research" ? "research" : "demo";
const { sql, drop, url } = await testDatabase(mode),
  password = secret(12),
  origin = `http://127.0.0.1:${port}`;
let code = 1;
if (mode === "research")
  await applyBatch(
    sql,
    { directory: [{ symbol: "EXMPL", name: "Example Corp Common Stock", exchange: "NYSE", securityType: "common", bankrupt: false }], records: 1, bytes: 0 },
    new Date(),
  );
else {
  await seedDemo(sql, () => {}, process.env.E2E_WARM ?? "2026-09-10");
  // The demo has no network extracts, so the section that shows them gets invented ones here.
  await sql`insert into desk.sources (id, connector, name, tier) values ('adanos:x', 'adanos', 'Adanos X', 'aggregate') on conflict do nothing`;
  await sql`insert into desk.attention (source_id, issuer_id, at, mentions, detail) select 'adanos:x', issuer_id, (select now_at from desk.sim_clock) - interval '1 hour', 42, ${sql.json({ extracts: [{ text: "@… thinks the $ZALD order is bigger than it looks", where: "X", votes: 12, at: "2026-09-16T13:55:00Z" }] })} from desk.instruments where symbol = 'ZALD'`;
  await sql`select desk.save_demo_base()`;
}
if (own[0] === "quiet") {
  // An open market, every source healthy, and no setup that qualifies.
  const at = await advanceTo(sql, etInstant("2026-09-21", 12));
  const [n] =
    await sql`select count(*)::int n from (select distinct on (d.event_id) d.state from desk.decisions d join desk.events e on e.id = d.event_id where e.stage not in ('superseded','expired') and e.last_material_at > ${new Date(+at - 5 * 86_400_000)} order by d.event_id, d.id desc) x where state = 'paper_candidate'`;
  if (n!.n) throw new Error("the quiet moment has a candidate");
}
const env = {
  ...process.env,
  // Next.js reads .env on its own. Blank values win over that file, so no real key can reach a test server.
  ...Object.fromEntries(Object.keys(envSchema.shape).map((k) => [k, ""])),
  CATALYST_SKIP_ENV_FILES: "1",
  APP_MODE: mode,
  APP_ORIGIN: origin,
  DATABASE_URL: url,
  OWNER_PASSWORD_HASH: encodeHash(await hash(password)),
  SESSION_SECRET: secret(48),
  CRON_SECRET: secret(32),
  E2E_ORIGIN: origin,
  E2E_PASSWORD: password,
};
const web = spawn("node_modules/.bin/next", ["start", "--hostname", "127.0.0.1", "--port", String(port)], { env, stdio: ["ignore", "ignore", "inherit"] });
try {
  for (let i = 0; i < 60; i++) {
    if (
      await fetch(`${origin}/api/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((r) => setTimeout(r, 250));
  }
  code = await new Promise<number>((r) => spawn("node_modules/.bin/playwright", ["test", ...own], { env, stdio: "inherit" }).on("exit", (c) => r(c ?? 1)));
} finally {
  web.kill("SIGTERM");
  await drop();
}
process.exit(code);
