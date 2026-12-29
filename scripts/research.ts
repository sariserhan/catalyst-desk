import { dbUp } from "./db-up";
import { launch } from "./launch";
import { ensureOwner } from "./setup-owner";
/** Real inputs in their own database. It never touches the demo, and no source is contacted unless ENABLE_COLLECTION is true. */
process.env.APP_MODE = "research";
const { loadEnvFiles } = await import("../src/server/env");
loadEnvFiles();
// A generated password would end up in the service log, so a service needs an existing login.
if (process.env.INVOCATION_ID && !process.env.OWNER_PASSWORD_HASH) throw new Error("No login yet. Run: APP_MODE=research pnpm setup:owner");
await dbUp("research");
const { ready } = await import("../src/server/db"),
  { untilOnline } = await import("../src/server/offline"),
  { setTimeout: wait } = await import("node:timers/promises"),
  sql = await untilOnline(ready, (ms) => wait(ms), console.log).catch((e: Error) => {
    throw new Error(`The research database is not ready. Run: APP_MODE=research pnpm db:migrate\n${e.message}`);
  });
await sql?.end();
launch("research", await ensureOwner("research"));
