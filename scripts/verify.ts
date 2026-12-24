import { spawn } from "node:child_process";

/** Every check, with independent ones side by side. Browser tests need the build, so they run last. */
const run = (name: string, cmd: string, args: string[]) =>
  new Promise<boolean>((done) => {
    const t = Date.now();
    let out = "";
    const c = spawn(`node_modules/.bin/${cmd}`, args, { env: { ...process.env, FORCE_COLOR: "0" } });
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    c.on("error", (e) => (out += e.message));
    c.on("close", (code) => {
      console.log(`${code === 0 ? "pass" : "FAIL"}  ${name}  ${((Date.now() - t) / 1000).toFixed(0)}s`);
      if (code !== 0) console.log(out);
      done(code === 0);
    });
  });
const first = await Promise.all([
  run("format", "prettier", ["--check", "."]),
  run("lint", "eslint", [".", "--max-warnings", "0"]),
  run("types", "tsc", ["--noEmit"]),
  run("unit tests", "vitest", ["run", "--project", "unit"]),
  run("integration tests", "vitest", ["run", "--project", "integration"]),
  run("production build", "next", ["build"]),
]);
const browser = first[5] ? await run("browser tests", "tsx", ["scripts/e2e.ts"]) : (console.log("skip  browser tests  the build failed"), false);
process.exit(first.every(Boolean) && browser ? 0 : 1);
