import { advanceTo, clock } from "../src/demo/sim";
import { runJetstream, wait } from "../src/runner/jetstream";
import { runAnalyst } from "../src/runner/analyst";
import { acquire, release } from "../src/runner/lease";
import { runSite } from "../src/runner/site";
import { HOLDER, registerSources, tick } from "../src/runner/tick";
import { isCopy } from "../src/server/copy";
import { db, ready } from "../src/server/db";
import { env } from "../src/server/env";
import { marketWatch } from "../src/server/local-model";
import { untilOnline } from "../src/server/offline";
const e = env(),
  stop = new AbortController(),
  log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);
if (e.RUNNER_MODE !== "worker") throw new Error("RUNNER_MODE is not worker. Only one runner may use a database");
for (const s of ["SIGINT", "SIGTERM"] as const)
  process.on(s, () => {
    log("finishing the current pass");
    stop.abort();
  });
const online = <T>(step: () => Promise<T>) => untilOnline(step, (ms) => wait(ms, stop.signal), log, stop.signal);
await online(ready);
const sql = db();
log(`worker started in ${e.APP_MODE} mode`);
if (e.APP_MODE === "demo") {
  // One real second is one simulated minute while playing. No network is used.
  while (!stop.signal.aborted) {
    try {
      const c = await clock(sql);
      if (c?.playing && (await acquire(sql, "runner", HOLDER, 60)))
        try {
          await advanceTo(sql, new Date(+c.now_at + 60_000));
        } finally {
          await release(sql, "runner", HOLDER);
        }
    } catch (x) {
      log(`error: ${(x as Error).message}`);
    }
    await wait(1_000, stop.signal);
  }
} else {
  if (await online(() => isCopy(sql))) throw new Error("DATABASE_URL is the website's copy. The worker belongs with the main database");
  await online(() => registerSources(sql));
  const stream = e.ENABLE_COLLECTION && e.ENABLE_JETSTREAM ? runJetstream(sql, stop.signal, log) : null;
  // Its own loop, so collection never waits for the model.
  const analyst = runAnalyst(sql, e, stop.signal, log),
    site = e.SITE_DATABASE_URL ? runSite(sql, e.SITE_DATABASE_URL, stop.signal, log) : null;
  if (!e.ENABLE_COLLECTION) log("ENABLE_COLLECTION is false, so no source is contacted");
  while (!stop.signal.aborted) {
    try {
      const r = await tick(sql, { now: new Date(), deadline: Date.now() + 50_000, least: 15_000, env: e });
      if (r.skipped) log(r.skipped);
      else if (Object.keys(r.ran).length)
        log(
          Object.entries(r.ran)
            .map(([k, v]) => `${k}=${v}`)
            .join(" "),
        );
    } catch (x) {
      log(`error: ${(x as Error).message}`);
    }
    // Prices are only read around market hours. No source is due more than once a minute outside them.
    await wait(marketWatch(new Date()) ? 20_000 : 60_000, stop.signal);
  }
  await Promise.all([stream, analyst, site]);
}
await sql.end({ timeout: 5 });
log("stopped");
// A socket whose other end no longer answers would keep the process alive for minutes.
process.exit(0);
