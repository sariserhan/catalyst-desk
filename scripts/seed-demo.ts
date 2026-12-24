import { seedDemo } from "../src/demo/sim";
import { ready } from "../src/server/db";
const t = Date.now(),
  sql = await ready();
await seedDemo(sql, (m) => console.log(`${((Date.now() - t) / 1000).toFixed(1)}s ${m}`));
await sql`select desk.save_demo_base()`;
console.log(`Demo ready in ${((Date.now() - t) / 1000).toFixed(1)}s`);
await sql.end();
