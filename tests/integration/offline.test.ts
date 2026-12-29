import { createServer, connect as dial, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runJetstream, wait } from "@/runner/jetstream";
import { connect, type Db } from "@/server/db";
import { untilOnline } from "@/server/offline";
import { testDatabase } from "./db";
/** A line to the test database that can be cut and restored. */
let t: Awaited<ReturnType<typeof testDatabase>>, sql: Db, server: Server, port: number;
const open = new Set<Socket>();
const restore = () => new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r())),
  cut = () =>
    new Promise<void>((r) => {
      server.close(() => r());
      for (const s of open) s.destroy();
    });
beforeAll(async () => {
  t = await testDatabase();
  const to = new URL(t.url),
    real = Number(to.port);
  server = createServer((a) => {
    const b = dial(real, to.hostname);
    for (const [s, other] of [
      [a, b],
      [b, a],
    ] as const) {
      open.add(s);
      s.on("error", () => {});
      s.on("close", () => {
        open.delete(s);
        other.destroy();
      });
      s.pipe(other);
    }
  });
  port = 0;
  await restore();
  port = (server.address() as { port: number }).port;
  to.port = String(port);
  sql = connect(to.href, 2);
}, 30_000);
afterAll(async () => {
  await sql.end({ timeout: 1 });
  if (server.listening) await cut();
  await t.drop();
});
it("waits while the database cannot be reached, and goes on when it can", async () => {
  await cut();
  const said: string[] = [],
    run = untilOnline(
      () => sql<{ n: number }[]>`select 1 n`,
      () => wait(100),
      (m) => said.push(m),
    );
  await wait(700);
  expect(said).toEqual(["waiting for the database: ECONNREFUSED"]);
  await restore();
  expect((await run)?.[0]?.n).toBe(1);
  expect(said.at(-1)).toBe("the database can be reached again");
});
it("does not wait out a mistake in the setup", async () => {
  await expect(
    untilOnline(
      () => sql`select 1 from desk.no_such_table`,
      () => wait(1),
      () => {},
    ),
  ).rejects.toThrow("does not exist");
});
it("can be stopped while it waits", async () => {
  const stop = new AbortController(),
    down = () => Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" }));
  setTimeout(() => stop.abort(), 50);
  expect(
    await untilOnline(
      down,
      (ms) => wait(ms, stop.signal),
      () => {},
      stop.signal,
    ),
  ).toBeNull();
});
it("keeps the post reader alive through an outage", async () => {
  // Paused, so it reads its settings but contacts no source.
  await t.sql`insert into desk.connectors (id, paused) values ('jetstream', true) on conflict (id) do update set paused = true`;
  await cut();
  const stop = new AbortController(),
    said: string[] = [];
  let reads = 0,
    failed = 0;
  const counted = new Proxy(sql, {
      apply: (f, self, args) => {
        const q = Reflect.apply(f, self, args);
        q.then(
          () => reads++,
          () => failed++,
        );
        return q;
      },
    }) as Db,
    run = runJetstream(counted, stop.signal, (m) => said.push(m));
  await wait(500);
  expect(said).toHaveLength(1);
  await restore();
  for (let i = 0; i < 60 && reads < 1; i++) await wait(100);
  expect(reads).toBe(1);
  expect(failed).toBeGreaterThan(0);
  expect(said).toHaveLength(1);
  stop.abort();
  await run;
}, 15_000);
