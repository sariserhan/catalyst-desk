import { dbUp } from "./db-up";
import { launch } from "./launch";
import { ensureOwner } from "./setup-owner";
/** One command: database, migrations, private sign-in, seed, web and worker. Repeating it keeps what exists. */
process.env.APP_MODE = "demo";
await dbUp("demo");
const password = await ensureOwner("demo"),
  { ready } = await import("../src/server/db"),
  sql = await ready();
if (!(await sql`select 1 from desk.sim_clock`).length) {
  console.log("Preparing the simulated market. This happens once and takes about 45 seconds.");
  const { seedDemo } = await import("../src/demo/sim");
  await seedDemo(sql);
  await sql`select desk.save_demo_base()`;
}
await sql.end();
launch("demo", password);
