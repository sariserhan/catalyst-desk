import { expect, it } from "vitest";
import { wait } from "@/runner/jetstream";
import { runSite } from "@/runner/site";
import { makeCopy, noteAll, track } from "@/server/copy";
import { connect } from "@/server/db";
import { testDatabase } from "./db";
it("keeps a new website copy up to date beside the worker, and refuses a database that is not one", async () => {
  const [main, site] = await Promise.all([testDatabase(), testDatabase()]),
    said: string[] = [],
    run = async (ms: number) => {
      const stop = new AbortController(),
        r = runSite(main.sql, site.url, stop.signal, (m) => said.push(m));
      await wait(ms);
      stop.abort();
      await r;
    };
  try {
    await main.sql`insert into desk.issuers (id, name, first_seen_at) values ('a', 'Alpha', now())`;
    await run(400);
    expect(said).toEqual(["website copy: off, because SITE_DATABASE_URL is not marked as the copy"]);
    expect(await site.sql`select 1 from desk.issuers`).toHaveLength(0);
    const a = connect(main.owner, 1),
      b = connect(site.owner, 1);
    await track(a);
    await noteAll(a);
    await makeCopy(b);
    await makeCopy(b);
    await Promise.all([a.end(), b.end()]);
    await site.sql`insert into desk.settings values ('transfer', '{"2026-12-30": 5}', now())`;
    await run(1_500);
    expect((await site.sql`select name from desk.issuers`).map((x) => x.name)).toEqual(["Alpha"]);
    expect((await main.sql`select value from desk.settings where key = 'transfer_site'`)[0]!.value).toEqual({ "2026-12-30": 5 });
    expect(said.at(-1)).toContain("0 replaced decisions");
  } finally {
    await Promise.all([main.drop(), site.drop()]);
  }
}, 30_000);
