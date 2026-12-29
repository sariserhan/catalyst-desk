/** What the network, or a database that is still starting, reports. A wrong password, a missing table or the wrong database is not among them. */
const OFFLINE = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENETUNREACH",
  "ENETDOWN",
  "EHOSTUNREACH",
  "EPIPE",
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "57P01",
  "57P03",
]);
export const isOffline = (e: unknown) => OFFLINE.has(String((e as { code?: unknown } | null)?.code));
const FIRST_MS = 2_000,
  LONGEST_MS = 30_000;
/** Repeats a step for as long as the database cannot be reached. Any other failure is thrown at once. Returns null if stopped while waiting. */
export async function untilOnline<T>(
  step: () => Promise<T>,
  wait: (ms: number) => Promise<void>,
  log: (m: string) => void,
  stop?: AbortSignal,
): Promise<T | null> {
  for (let n = 0; !stop?.aborted; n++) {
    try {
      const r = await step();
      if (n) log("the database can be reached again");
      return r;
    } catch (e) {
      if (!isOffline(e)) throw e;
      if (!n) log(`waiting for the database: ${(e as { code: string }).code}`);
      await wait(Math.min(LONGEST_MS, FIRST_MS * 2 ** Math.min(n, 5)));
    }
  }
  return null;
}
