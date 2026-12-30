# Activation

Do these in order. Each step works without the later ones. Put values straight into `.env` in an editor. Never paste a key into a chat, a URL or a command.

## 1. Real data on your computer

1. Run `pnpm demo` once and look around.
2. Copy `.env.example` to `.env` if you have none, then run `chmod 600 .env`.
3. Choose the database.
   - **Bundled (default):** leave `DATABASE_URL` and `MIGRATION_DATABASE_URL` blank.
   - **Your own server:** fill in both. The app then never starts Docker or changes that server by itself. Create the tables with `APP_MODE=research pnpm db:migrate`.
4. Choose the login. Your own `OWNER_PASSWORD_HASH`, `SESSION_SECRET` and `CRON_SECRET` are used as they are. If they are blank, run `APP_MODE=research pnpm setup:owner`.
5. Run `APP_MODE=research pnpm env:check`. Expect `configured` beside every required name and no `invalid`.
6. Run `pnpm smoke`. Expect `working` for each connected source. Adanos and SentiSense are listed as not checked, to protect their allowances.
7. Set `ENABLE_COLLECTION=true`, then run `pnpm research` and open http://127.0.0.1:3401.

**Success looks like this:** Settings shows each source with a recent success. The first market screen covers about 5,000 stocks and finishes within a few minutes. The watchlist fills within 15 minutes. New positions are only considered while the market is open.

### Keys

| Variable                                     | Where to get it                                                                                                                                                                                                                                                                                                                                                                                                                             | Without it                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `SEC_USER_AGENT`                             | Your app name and a real contact address. [SEC rules](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data)                                                                                                                                                                                                                                                                                                      | No filings                                        |
| `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` | A free [paper account](https://docs.alpaca.markets/us/docs/paper-trading). Never a live one                                                                                                                                                                                                                                                                                                                                                 | No prices, so nothing can qualify                 |
| `FINNHUB_API_KEY`                            | [Free plan](https://finnhub.io/pricing)                                                                                                                                                                                                                                                                                                                                                                                                     | No Finnhub news                                   |
| `ADANOS_API_KEY`                             | [Free plan](https://adanos.com/docs/quickstart)                                                                                                                                                                                                                                                                                                                                                                                             | No X or Reddit totals from Adanos                 |
| `SENTISENSE_API_KEY`                         | [Free key, no card](https://sentisense.ai/stock-sentiment-api/)                                                                                                                                                                                                                                                                                                                                                                             | No talk volume or tone from SentiSense            |
| `SAM_GOV_API_KEY`                            | [SAM.gov account page](https://open.gsa.gov/api/get-opportunities-public-api/)                                                                                                                                                                                                                                                                                                                                                              | No contract notices                               |
| `ENABLE_JETSTREAM=true`                      | No key                                                                                                                                                                                                                                                                                                                                                                                                                                      | No Bluesky posts                                  |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL`            | [Ollama](https://docs.ollama.com/faq) on this computer, started with `OLLAMA_NO_CLOUD=1`, with a model you already have. `gemma4:26b-a4b-it-qat` is the tested choice and needs about 16 GB of free memory. Notes take 10 to 25 seconds each on 6 CPU threads and are written in the background. While collection is on, the model stays loaded from an hour before the open until 15 minutes after the close. Test it with `pnpm ai:check` | Rules-based wording, which is complete on its own |

Restart the app after changing `.env`.

### Keep it running on Linux

```sh
pnpm service:install
journalctl --user -u catalyst-desk -f
```

This installs [the unit file](../deploy/catalyst-desk.service) with your paths, enables it at boot and starts it. It restarts within about 15 seconds if web or worker stops. Surviving logout and reboot needs lingering (`loginctl enable-linger "$USER"`) and, for the bundled database, Docker enabled at boot. The command tells you if either is missing. Run `pnpm build` before restarting it after a code update.

Pause it with `systemctl --user stop catalyst-desk`. Remove it with `systemctl --user disable --now catalyst-desk`, and the backups with `systemctl --user disable --now catalyst-backup.timer`.

### Open it from another computer

The app listens only on this computer. From the Mac, forward the port and open http://127.0.0.1:3401 there:

```sh
ssh -N -L 3401:127.0.0.1:3401 you@linux-computer
```

Do not publish the port.

## 2. Backups and rollback

- On Linux, `pnpm service:install` also schedules a backup every night at 22:30 New York time, or at the next start if the computer was off. Each copy goes to `backups/daily/` and is test-restored. The newest 30 are kept. A failure appears under Position and alerts.
- `APP_MODE=research pnpm db:backup` makes an extra copy in `backups/`, which is never removed for you.
- Copy these files to another device as well. They do not survive a failed disk here.
- `APP_MODE=research pnpm db:restore-check` restores the latest manual copy, or the file you name after it, into a temporary database and compares it. It needs the bundled PostgreSQL.
- To roll back the code, stop the app, return to the earlier version, then `pnpm install` and `pnpm build`. Migrations only add things. If an older version cannot use the newer schema, restore the backup made before the update.

## 3. Optional: hosted copy on Vercel

Nothing here is active. Skip it if the Linux computer is enough.

1. Check the Vercel account, project and branch. Leave your other projects alone.
2. Use a separate free PostgreSQL project with no paid add-ons, such as [Supabase Free](https://supabase.com/pricing). Keep its data API off for the `desk` schema.
3. On your own computer, set `MIGRATION_DATABASE_URL` to the direct or session address (port 5432) and run `APP_MODE=research pnpm db:migrate`. Never migrate during a web build.
4. Set `DATABASE_URL` for the app. On Vercel use the transaction pooler (port 6543).
5. Connections to a remote database must present a trusted certificate. Supabase's is built in. If another server uses its own authority, download its certificate and start the app with `NODE_EXTRA_CA_CERTS=/path/to/ca.crt`. Do not switch verification off.
6. In Vercel, for Production only, add as sensitive values: `APP_MODE=research`, `APP_ORIGIN` (the exact https address), `DATABASE_URL`, `OWNER_PASSWORD_HASH`, `SESSION_SECRET`. Do not add `MIGRATION_DATABASE_URL`, and give Preview none of these.
7. Redeploy. Check sign-in, that a signed-out window sees nothing, and that data survives another redeploy.
8. Choose exactly one runner:
   - **Local worker with a copy (recommended).** The main database stays on the Linux computer. In its `.env`, set `SITE_DATABASE_URL` to the hosted database's app login and `SITE_MIGRATION_DATABASE_URL` to the login that owns its tables, then run `APP_MODE=research pnpm db:site`. The worker sends every change to the hosted copy within about a minute, and brings back what you do on the website. The copy leaves out replaced decisions after a week and quarter-hour prices after five weeks. Run `pnpm db:site` again after each update that adds a migration. Hosted plans limit downloads, and this keeps them small.
   - **Local worker without a copy.** Point the Linux computer's `DATABASE_URL` at the hosted database. Every round then reads from it over the internet.
   - **Vercel polling.** Set `RUNNER_MODE=vercel`, `ENABLE_COLLECTION=true`, `ENABLE_HOSTED_SCHEDULE=true`, `CRON_SECRET` and the provider keys in Vercel. Stop the local worker. Copy [the example](../deploy/vercel.cron.example.json) to `vercel.json` and deploy. It runs every five minutes, in UTC. Bluesky and the local model are unavailable, and prices can be more than five minutes old, so paper entries will often be refused.

   Vercel now recommends [Schedules](https://vercel.com/docs/schedules) for new work. The handler is a plain `GET /api/cron` that requires `Authorization: Bearer <CRON_SECRET>`, which is what [cron jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs) send.

**Costs.** Hosting uses your existing plan and this project cannot promise a zero bill. Before turning on polling, set a [spend limit and alerts](https://vercel.com/docs/spend-management). To stop at once, set `ENABLE_HOSTED_SCHEDULE=false` and redeploy, or pause the project. The local app keeps working without Vercel.

**Roll back a deployment** by promoting the previous one in Vercel. Database changes are not undone by that.

## 4. Replacing a key

1. Create the new key at the provider, put it in `.env` (or Vercel) and restart.
2. Press Test beside the source in Settings.
3. Revoke the old key at the provider.

Changing `SESSION_SECRET` signs everyone out. Changing `CRON_SECRET` needs a redeploy. To change your password, run `APP_MODE=research pnpm setup:owner`, or replace the hash in `.env` if you keep it there. Store only the hash: the password itself does not belong in any file.

If a key may have leaked, revoke it first.
