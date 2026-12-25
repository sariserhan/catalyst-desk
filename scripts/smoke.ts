import { ProviderError, safeFetch } from "../src/providers/http";
import type { Batch } from "../src/providers/types";
import { ADAPTERS } from "../src/runner/tick";
import { env } from "../src/server/env";
import { modelStatus } from "../src/server/local-model";

/** Opt-in live check. It reads each connected source once and stores nothing. Adanos is skipped to protect its allowance. */
process.env.APP_MODE = "research";
const e = env(),
  only = process.argv.slice(2),
  now = new Date();
const describe = (b: Batch) =>
  Object.entries(b)
    .filter(([, v]) => Array.isArray(v) && v.length)
    .map(([k, v]) => `${(v as unknown[]).length} ${k}`)
    .concat(Object.keys(b.documents ?? {}).length ? [`${Object.values(b.documents!).flat().length} documents`] : [])
    .join(", ") || "no records";
const results = await Promise.all(
  ADAPTERS.filter((a) => !only.length || only.includes(a.id)).map(async (a) => {
    const missing = a.needs.filter((k) => !e[k]);
    if (missing.length) return [a.id, "not connected", `set ${missing.join(", ")}`];
    const t = Date.now();
    try {
      const b = await a.run({
        fetch: safeFetch,
        env: e,
        now,
        cursor: {},
        symbols: ["SPY", "AAPL", "MSFT"],
        ciks: ["0000320193"],
        watches: [{ issuerId: "check", name: "Pfizer Inc." }],
        deadline: Date.now() + 45_000,
        screen: { price: 10, dollarVolume: 50_000_000 },
      });
      return [
        a.id,
        b.notes?.length ? "partly working" : "working",
        `${describe(b)} in ${((Date.now() - t) / 1000).toFixed(1)}s${b.notes?.length ? `. ${b.notes.join("; ")}` : ""}`,
      ];
    } catch (x) {
      return [a.id, "failed", x instanceof ProviderError ? `${x.kind}: ${x.message}` : "internal error"];
    }
  }),
);
if (!only.length)
  results.push(
    ["adanos", e.ADANOS_API_KEY ? "not checked" : "not connected", e.ADANOS_API_KEY ? "each call uses the monthly allowance" : "set ADANOS_API_KEY"],
    [
      "sentisense",
      e.SENTISENSE_API_KEY ? "not checked" : "not connected",
      e.SENTISENSE_API_KEY ? "each call uses the monthly allowance" : "set SENTISENSE_API_KEY",
    ],
    ["local model", await modelStatus(e), "optional"],
  );
for (const [id, status, detail] of results) console.log(`${id!.padEnd(18)} ${status!.padEnd(15)} ${detail}`);
process.exit(results.some((r) => r[1] === "failed") ? 1 : 0);
