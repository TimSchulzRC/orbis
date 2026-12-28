# Orbis

Notes that link to each other and projects with tasks, in one app. Self-hosted, works in the browser on every device (also offline), as a desktop app for macOS, Windows and Linux, and through AI agents via MCP. German and English.

## Installation

With Docker, you only need [`docker-compose.yaml`](docker-compose.yaml):

```bash
mkdir orbis && cd orbis
# put docker-compose.yaml here
docker compose up -d
```

Open `http://<host>:8480` and create the first account. Optional settings go into `.env` (see [`.env.example`](.env.example)). All data lives in `./data`; back it up while the server is stopped. An item deleted for good stays in older backups, and restoring one brings it back.

Update: `docker compose pull && docker compose up -d`

## Signing in

`ORBIS_LOGIN` in `.env` lists the ways, default `password,passkey` (details in [`.env.example`](.env.example)):

| Way                | In `ORBIS_LOGIN` | Needs                                                                                |
| ------------------ | ---------------- | ------------------------------------------------------------------------------------ |
| Email and password | `password`       | –                                                                                    |
| Code by email      | `code`           | `ORBIS_SMTP_URL` (or `log`: the codes go to the server log)                          |
| Passkeys           | `passkey`        | `ORBIS_PUBLIC_URL` with `https://`                                                   |
| OAuth              | –                | `ORBIS_PUBLIC_URL` and an OpenID Connect provider (`ORBIS_OIDC_*`), GitHub or Google |

E.g. `ORBIS_LOGIN=code,passkey`: no passwords. With `ORBIS_LOGIN=passkey` a new account takes only a name, an email address and a passkey, and the server needs no mail; what to do when all passkeys are lost is in [`.env.example`](.env.example). Before turning codes on for accounts made with passwords or passkeys, read what their first code does in [`.env.example`](.env.example).

## Release channels

Choose with `ORBIS_VERSION` in `.env`:

| Tag       |                                          |
| --------- | ---------------------------------------- |
| `latest`  | stable releases (default)                |
| `nightly` | newest changes, at most every six hours  |
| `dev`     | every commit to `main`, for testing only |

Or pin a version, e.g. `0.0.2`. Going back after an update may need a backup of `./data`.

Without the web app (sync, API and MCP only): `ORBIS_WEB_APP=off`. Apps on another origin call the server only if it lets them: the desktop app always, others when `ORBIS_APP_ORIGINS` names their origin (e.g. a web app served by another host, built with `VITE_ORBIS_SERVER=<server>`, or the web app of another Orbis server that connects this one under Settings → Account). `https://host:*` lets in that host on any port (https only), e.g. dev servers; every service on it then counts as an app. A web app on https reaches further servers only over https. They sign in with a password or a code by email, so a server with passkeys alone lets none of them in; passkeys and OAuth stay on the server's own page, and so does signing up with an invite where the server confirms addresses by code.

## Desktop app

The same interface as the web app (both use `packages/ui`), with a server of its own on the device: workspaces **on this device** work without a network. A new workspace can go **on a server** instead; the first time you enter its address and sign in there.

Installers are attached to each [release](https://github.com/TimSchulzRC/orbis/releases): nightly and stable, like the image. The app looks there for a newer release of its own channel (the cloud button at the bottom of the sidebar, and every half hour); a click downloads its installer. Hovering that button shows what a new version changes; afterwards the settings list it under _About Orbis_. Builds of the workflow [Desktop](.github/workflows/desktop.yml) (a run's artifacts) are dev versions and look for none. Every pull request gets "Orbis Dev" for Apple Silicon to download, a dev version that sits beside the installed app ([details](docs/releasing.md#builds-of-a-pull-request)). The Mac app is signed ad hoc, not notarized: open it once via System Settings › Privacy & Security › _Open anyway_, or run `xattr -dr com.apple.quarantine /Applications/Orbis.app`.

## Development

With [Bun](https://bun.sh):

```bash
bun install
bun run dev         # server on :8480 and the web app with hot reload
bun test            # unit and integration tests
bun run test:browser  # parts of the interface on their own, in Chromium
bun run test:e2e    # the built app against real servers
bun run test:e2e:desktop  # the desktop app (Electron), its local server and a remote one
bun run typecheck
bun run lint        # Biome: format, lint rules, sorted imports (read-only)
bun run fix         # Biome: apply the safe fixes and format
bun run check       # everything CI runs for a pull request, side by side
bun run desktop     # build and start the desktop app
bun run desktop:dist   # its installer for this system, in apps/desktop/release
```

A pull request is ready to merge when `bun run check` passes: Biome counts warnings as failures too. The rules are in [`biome.jsonc`](biome.jsonc); for VS Code the repository recommends the Biome extension and formats on save.

The browser tests need Chromium once: `bunx playwright install chromium`.

The iPhone app lives in [`apps/mobile`](apps/mobile) with its own dependencies; its README says how to build it and put it on a phone.

More in [`docs`](docs): [CI](docs/ci.md), [file API](docs/files-api.md), [releasing](docs/releasing.md), [background dev servers](scripts/README.md).

## License

[AGPL-3.0-or-later](LICENSE)
