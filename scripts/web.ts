import { spawn } from "node:child_process";
import { env } from "../src/server/env";
const e = env(),
  cmd = process.argv[2] === "dev" ? "dev" : "start",
  u = new URL(e.APP_ORIGIN),
  port = process.env.PORT ?? (u.port || "3400");
// Loopback only. Use an SSH forward to reach it from another machine.
const child = spawn("node_modules/.bin/next", [cmd, "--hostname", "127.0.0.1", "--port", port], { stdio: "inherit", env: process.env });
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => child.kill(s));
child.on("exit", (c) => process.exit(c ?? 0));
