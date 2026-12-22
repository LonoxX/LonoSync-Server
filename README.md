<div align="center">

<h1>LonoSync Server</h1>

<p>Self-hosted, end-to-end encrypted sync server and web app for LonoSync</p>

<p><a href="https://github.com/LonoxX/LonoSync-Server/issues/new"><img src="docs/images/icons/bug.svg" width="14" height="14" alt=""> Report Bug</a> · <a href="https://github.com/sponsors/LonoxX"><img src="docs/images/icons/heart.svg" width="14" height="14" alt=""> Support me</a> · <a href="https://ko-fi.com/lonoxx"><img src="docs/images/icons/coffee.svg" width="14" height="14" alt=""> Ko-fi</a> · <a href="https://buymeacoffee.com/lonoxx"><img src="docs/images/icons/pizza.svg" width="14" height="14" alt=""> Buy me a Pizza</a></p>

<p>
<img src="https://img.shields.io/github/v/release/LonoxX/LonoSync-Server" alt="GitHub Release">
<img src="https://img.shields.io/github/actions/workflow/status/LonoxX/LonoSync-Server/check.yml?label=check" alt="Check Workflow">
<img src="https://img.shields.io/github/license/LonoxX/LonoSync-Server" alt="GitHub License">
<img src="https://img.shields.io/github/stars/LonoxX/LonoSync-Server" alt="GitHub Stars">
</p>

</div>

The server behind the [LonoSync Obsidian plugin](https://github.com/LonoxX/LonoSync). It keeps your devices in sync and comes with a web app for your account, devices, shares and server administration. Note contents, file names and keys are encrypted on the devices before they reach the server.

## Installation

You need a Linux host with Git and Docker Compose. Compose runs LonoSync, PostgreSQL 18 and S3-compatible storage, optionally with Caddy for automatic HTTPS.

```bash
git clone https://github.com/LonoxX/LonoSync-Server.git
cd LonoSync-Server
sh scripts/generate-secrets.sh
docker compose up --build -d --wait
```

The [self-hosting guide](docs/self-hosting.md) covers HTTPS, reverse proxies, updates and backups.

## Getting started

1. **Setup code:** `docker compose logs lonosync | grep "setup code"` shows a one-time code.
2. **Admin account:** Open the web app at `http://127.0.0.1:8787`, click **Create account** and use the setup code as the invite code. The first account becomes the administrator.
3. **More users:** Create invite codes under **Admin**.
4. **Devices:** Install the LonoSync plugin and sign in with the server address and your account.

## Features

### Sync server

- Real-time sync over WebSocket, offline devices catch up later
- Conflict detection, version history and restorable deletions
- Deduplicated, encrypted chunk storage in any S3-compatible bucket
- Invite codes, storage quotas, revocable device sessions with remote sign-out and wipe
- Automatic cleanup of unused data

### Web app

- Overview of your devices, storage and sync state
- Shared folders with other users, with safety numbers to check their keys
- Public read-only note links with view and time limits, rendering Markdown, Canvas, Excalidraw and Mermaid
- Account settings: username, password, language and folders excluded on all devices
- Admin panel for users, roles, quotas and invite codes
- English and German

## How it works

All encryption happens on the devices (plugin and web app). The server never receives a password, a key, a file name or note content. It does see account and device data: usernames, device names, platform and computer name, the last IP address, file sizes and timestamps.

- **Sign-in:** The device derives keys from the password with Argon2id and a per-account salt. It sends only a derived authentication key, which the server stores as a hash. The vault key is wrapped with a password-derived key, so new devices can unlock the vault after signing in.
- **Files:** Each file is split into content-defined chunks (FastCDC, up to 4 MiB) and encrypted with AES-GCM. Chunks are stored under HMAC-SHA256 identifiers, so identical content is deduplicated without revealing it. Paths and metadata travel as encrypted blobs; the server sees only opaque IDs, sizes and timestamps.
- **Sync:** Devices commit changes over `/ws`. The server orders them per vault, detects conflicting edits, keeps deletion markers for offline devices and a bounded version history, and streams changes to the other devices.
- **Shared folders:** Members exchange the folder key via ECDH (P-256). Private keys are stored only in wrapped form. Removing a member rotates the folder key.
- **Public links:** The link key sits after the `#` in the URL, which browsers never send to the server. Share pages render in the browser with a strict Content-Security-Policy and sanitised HTML; recipients need no account.

## Configuration

All settings are environment variables in `.env`, documented in [.env.example](.env.example). `scripts/generate-secrets.sh` creates the file and fills in the passwords and keys. The most important settings are listed in the [self-hosting guide](docs/self-hosting.md#2-configure).

## Development

Requires Node.js 26, PostgreSQL and S3-compatible storage.

```bash
npm ci
npm run dev        # server on http://localhost:8787
npm run dev:app    # web app on http://localhost:5173, proxies /api and /ws to the server
npm run typecheck  # server and web app
npm run build      # web app into dist/, served by the server
```

`npm run dev` needs the same environment variables as the Docker image, at least `DATABASE_URL`, `JWT_SECRET`, `S3_ENDPOINT`, `S3_ACCESS_KEY` and `S3_SECRET_KEY`. The database schema in `schema.sql` is created on the first start.

- `src/`: the server (Fastify, PostgreSQL, S3, WebSocket)
- `src/app/`: the web app (React, Vite, Tailwind CSS)
- `src/shared/`: protocol types and encryption code used by both

Every push and pull request runs type check, build and a full Docker Compose start in the `Check` workflow. Work happens on `develop`. Every push to `master` creates a release when there are new commits: the version follows from the commit messages (`fix:` raises the patch version, `feat:` the minor version, `feat!:` the major version), and the image is published as `ghcr.io/lonoxx/lonosync-server`.

## Security

Please report vulnerabilities privately, see [SECURITY.md](SECURITY.md).

## Credits

- Web app: [React](https://react.dev), [Vite](https://vite.dev), [Tailwind CSS](https://tailwindcss.com)
- Share pages: [Excalidraw](https://github.com/excalidraw/excalidraw), [Mermaid](https://mermaid.js.org), [KaTeX](https://katex.org), [highlight.js](https://highlightjs.org), [marked](https://marked.js.org), [DOMPurify](https://github.com/cure53/DOMPurify)
- Hashing: [hash-wasm](https://github.com/Daninet/hash-wasm) (MIT)
- Icons from [Lucide](https://lucide.dev) (ISC), fonts Hanken Grotesk and IBM Plex Mono

## License

AGPL-3.0, see [LICENSE](LICENSE). If you run a modified version as a network service, you must offer its source code to its users.
