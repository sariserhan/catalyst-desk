import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, globSync, statSync } from "node:fs";
import { env } from "../src/server/env";
import type { Mode } from "./lib";
/** True when there is no build, or something it depends on changed since. */
function outdated() {
  if (!existsSync(".next/BUILD_ID")) return true;
  const built = statSync(".next/BUILD_ID").mtimeMs;
  return globSync(["src/**/*.*", "public/**/*.*", "package.json", "next.config.ts", "postcss.config.mjs"]).some((f) => statSync(f).mtimeMs > built);
}
/** Builds when needed, then runs web and worker together. Stopping one stops both cleanly. */
export function launch(mode: Mode, password: string | null) {
  const setup = mode === "demo" ? "pnpm setup:owner" : "APP_MODE=research pnpm setup:owner";
  if (outdated()) {
    console.log("Building the app.");
    const b = spawnSync("node_modules/.bin/next", ["build"], { stdio: "inherit" });
    if (b.status) process.exit(b.status ?? 1);
  }
  if (process.argv.includes("--prepare")) {
    console.log(password ? `Ready. Your private password, shown once: ${password}` : "Ready.");
    process.exit(0);
  }
  const run = (f: string, ...a: string[]) => spawn("node_modules/.bin/tsx", [f, ...a], { stdio: "inherit", env: process.env }),
    kids: ChildProcess[] = [run("scripts/web.ts", "start"), run("scripts/worker.ts")];
  console.log(`\nCatalyst Desk ${mode}: ${env().APP_ORIGIN}`);
  if (password) console.log(`Your private password, shown once: ${password}\nTo choose another: ${setup}\n`);
  else console.log(`Sign in with your existing password. Forgotten it? ${setup}\n`);
  let ending = false;
  const end = () => {
    if (ending) return;
    ending = true;
    for (const k of kids) k.kill("SIGTERM");
  };
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, end);
  for (const k of kids)
    k.on("exit", (c) => {
      // Killed or crashed on its own is a failure, so a service manager restarts both.
      if (!ending) process.exitCode = c || 1;
      end();
    });
}
