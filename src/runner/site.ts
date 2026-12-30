import { exchange, isCopy, prune, shapes } from "@/server/copy";
import { connect, recordTransfer, type Db } from "@/server/db";
import { marketWatch } from "@/server/local-model";
import { isOffline } from "@/server/offline";
import { wait } from "./jetstream";
/** Beside collection and never in front of it. While the website's database cannot be reached, changes wait here. */
export async function runSite(main: Db, url: string, stop: AbortSignal, log: (m: string) => void) {
  // One lasting connection, because each new one costs more than a quiet round.
  const site = connect(url, 1, false, true);
  let trimmed = 0,
    behind = false,
    said = "";
  const once = (m: string) => {
    if (m !== said) log(`website copy: ${(said = m)}`);
  };
  let all: Awaited<ReturnType<typeof shapes>> | null = null;
  while (!stop.aborted) {
    let more = false;
    try {
      if (!all) {
        if (!(await isCopy(site)) || (await isCopy(main))) {
          once("off, because SITE_DATABASE_URL is not marked as the copy");
          break;
        }
        const [here, there] = await Promise.all([shapes(main), shapes(site)]);
        if (JSON.stringify([...here].sort()) !== JSON.stringify([...there].sort())) {
          once("waiting, because the two databases need the same migrations");
          await wait(600_000, stop);
          continue;
        }
        all = here;
      }
      const { back, out } = await exchange(main, site, all, stop, (m) => once(m));
      more = back.more || out.more;
      if (back.sent + back.removed) log(`website copy: ${back.sent + back.removed} changes made on the website brought here`);
      if (more !== behind || said === "waiting for the connection") once(more ? "catching up" : "up to date");
      behind = more;
      if (!more && Date.now() - trimmed > 6 * 3600_000) {
        const p = await prune(site, new Date());
        trimmed = Date.now();
        log(`website copy: ${p.mb} MB, ${p.decisions} replaced decisions and ${p.bars} old prices left out`);
        // What the website itself has read, so the total can be shown here.
        const [t] = await site<{ value: Record<string, number> }[]>`select value from desk.settings where key = 'transfer'`;
        if (t)
          await main`insert into desk.settings values ('transfer_site', ${main.json(t.value)}, now()) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
      }
      await recordTransfer(main, new Date()).catch(() => {});
    } catch (e) {
      if (!stop.aborted) once(isOffline(e) ? "waiting for the connection" : `error: ${(e as Error).message}`);
    }
    await wait(more ? 500 : marketWatch(new Date()) ? 30_000 : 60_000, stop);
  }
  await site.end({ timeout: 5 });
}
