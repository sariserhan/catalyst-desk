import { tick } from "../src/runner/tick";
import { ready } from "../src/server/db";
import { env } from "../src/server/env";
const e = env();
if (e.APP_MODE === "demo") throw new Error("The demo has its own clock. Use the controls in the app, or set APP_MODE=research");
const sql = await ready();
console.log(JSON.stringify(await tick(sql, { now: new Date(), deadline: Date.now() + 50_000, env: e })));
await sql.end();
