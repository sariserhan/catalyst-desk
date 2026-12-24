# Catalyst Desk

A private research desk for one US stock swing trader. It gathers public information, shows what supports and contradicts each story, and measures whether anything useful is left after the news reaches you. It simulates trades on paper. It cannot place orders.

## Start the demo

You need Node 24, pnpm 11 and Docker (Linux x64 or macOS).

```sh
pnpm install
pnpm demo
```

Open http://127.0.0.1:3400. The first start takes about a minute and creates its own database credentials.

- **Sign-in:** if `.env` has your `OWNER_PASSWORD_HASH`, use that password. Otherwise a password is generated and shown once.
- **Data:** companies and prices are fictional, and the demo contacts no outside service. Play, Next event, Next session and Reset demo move its clock.
- **Repeat runs** keep your data and login. Ctrl+C stops it cleanly.

![Today](docs/screenshots/today-desktop.png)

## Use real sources

Real data lives in a separate database. Follow [docs/activation.md](docs/activation.md). Nothing is contacted until you set `ENABLE_COLLECTION=true`.

## Commands

| Command                                    | What it does                                                                                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm demo`                                | Database, sign-in, sample market, web and worker                                                                                                                          |
| `pnpm research`                            | The same for real data, without samples                                                                                                                                   |
| `pnpm dev`                                 | Web only, reloading as you edit                                                                                                                                           |
| `pnpm worker` / `pnpm tick`                | Continuous collection / one research pass                                                                                                                                 |
| `pnpm env:check`                           | Which settings are configured, missing or invalid. Never prints values                                                                                                    |
| `pnpm smoke`                               | Reads each connected source once and stores nothing                                                                                                                       |
| `pnpm check:quotes`                        | During market hours, checks for just over a minute that live prices keep arriving. Add `--ask` to test the connection at any time                                         |
| `pnpm ai:check`                            | Tries the local model on five invented cases. `--real` reads five of today's public headlines instead, `--compare=name` also runs another installed model. Stores nothing |
| `pnpm setup:owner`                         | Choose a new password                                                                                                                                                     |
| `pnpm db:check`                            | Creates missing database credentials and validates the Compose file                                                                                                       |
| `pnpm db:migrate`                          | Apply schema changes                                                                                                                                                      |
| `pnpm db:backup` / `pnpm db:restore-check` | Save a copy / prove it restores                                                                                                                                           |
| `pnpm service:install`                     | Linux service that survives logout and reboot, with a nightly backup                                                                                                      |
| `pnpm verify`                              | Format, lint, types, unit, integration and browser tests, production build                                                                                                |

Commands use the demo unless you put `APP_MODE=research` in front or in `.env`. `pnpm research`, `pnpm smoke` and `pnpm ai:check` always use research settings. Browser tests need `pnpm exec playwright install chromium` once. GitHub runs the same checks on every push and pull request, without any keys.

## If something goes wrong

| Problem                                                   | Fix                                                                                                   |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Docker is not available                                   | Set `DATABASE_URL` in the shell to an empty PostgreSQL 17 database on this computer, then `pnpm demo` |
| Forgotten password                                        | `pnpm setup:owner`. If `.env` holds the hash, replace it there                                        |
| "OWNER_PASSWORD_HASH must be an Argon2id hash"            | Something expanded its `$` signs. Paste the full hash into `.env` again. Quotes are optional          |
| Compose says `CATALYST_ADMIN_PASSWORD` is missing         | `pnpm db:check`, then `docker compose -f database/compose.yaml ...`                                   |
| Database password rejected after `database/.env` was lost | Restore that file. The stored volume still has the old password                                       |
| Demo is in a strange state                                | Reset demo in the app, or `pnpm db:seed-demo`                                                         |

## More

- [Activation, hosting, keys and rollback](docs/activation.md)
- [Data sources and terms](docs/data-sources.md)
- [Scoring, risk rules and their limits](docs/scoring-and-risk.md)

Code: `src/domain` holds the pure rules, `src/engine` applies them to stored data, `src/providers` reads sources, `src/runner` schedules work, `src/app` is the interface. Applied migrations are checksummed, so change the schema by adding a file.
