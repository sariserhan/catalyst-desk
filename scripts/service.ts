import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { loadEnvFiles } from "../src/server/env";
/** Installs the Linux user service for research mode, and its nightly backup. Whether sources are contacted still depends on ENABLE_COLLECTION. */
const sh = (cmd: string, ...args: string[]) => spawnSync(cmd, args, { encoding: "utf8" }),
  must = (cmd: string, ...args: string[]) => {
    const r = sh(cmd, ...args);
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.error?.message}`);
    return r.stdout.trim();
  };
process.env.APP_MODE = "research";
loadEnvFiles();
if (!process.env.OWNER_PASSWORD_HASH) throw new Error("Create your login first: APP_MODE=research pnpm setup:owner");
const pnpm = must("sh", "-c", "command -v pnpm"),
  unit = (name: string) =>
    readFileSync(`deploy/${name}`, "utf8")
      .replace(/^WorkingDirectory=.*$/m, `WorkingDirectory=${process.cwd()}`)
      .replace(/^ExecStart=\S+/m, `ExecStart=${pnpm}`)
      .replace(/^ExecStartPre=.*$/m, `ExecStartPre=/usr/bin/test -x ${process.execPath}`),
  names = ["catalyst-desk.service", "catalyst-backup.service", "catalyst-backup.timer"],
  dir = `${homedir()}/.config/systemd/user`;
mkdirSync(dir, { recursive: true });
for (const n of names) writeFileSync(`${dir}/${n}`, unit(n), { mode: 0o644 });
must("systemd-analyze", "--user", "verify", ...names.map((n) => `${dir}/${n}`));
must("systemctl", "--user", "daemon-reload");
must("systemctl", "--user", "enable", "--now", "catalyst-desk", "catalyst-backup.timer");
console.log("Installed and started. Logs: journalctl --user -u catalyst-desk -f\nA backup runs every night. Its log: journalctl --user -u catalyst-backup");
if (!/yes/.test(sh("loginctl", "show-user", userInfo().username, "-p", "Linger").stdout))
  console.log(`To keep it running after logout and start it at boot, run once: loginctl enable-linger ${userInfo().username}`);
if (!/^enabled/.test(sh("systemctl", "is-enabled", "docker").stdout))
  console.log("Docker does not start at boot. The bundled database needs it: sudo systemctl enable docker");
