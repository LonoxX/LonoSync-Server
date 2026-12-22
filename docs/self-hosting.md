# Self-hosting LonoSync

This guide sets up your own LonoSync server with Docker Compose: LonoSync (sync server and web app in one image), PostgreSQL 18, S3-compatible object storage (RustFS) and, optionally, Caddy for automatic HTTPS. All files mentioned here live in this repository: `docker-compose.yml`, `.env.example`, `scripts/generate-secrets.sh` and `deploy/Caddyfile`.

Everything is end-to-end encrypted on your devices. The server never sees note contents, file names, passwords or keys. It does see account and device data such as usernames, device names, the last IP address, file sizes and timestamps. Losing your password means losing access to your vault, and the server operator cannot recover it.

## Requirements

- A Linux host with Docker Engine and the Compose plugin (`docker compose version`).
- About 1 GB RAM for the whole stack, plus disk space for your vaults (and their version history).
- A domain name pointing at the host for HTTPS. Browsers allow the web app's encryption only over HTTPS or on `localhost`, so a plain `http://` LAN address does not work for the web app.

## 1. Get the source

Clone the repository with Git. Compose builds the image locally.

```bash
git clone https://github.com/LonoxX/LonoSync-Server.git
cd LonoSync-Server
```

## 2. Configure

Run the following command in the checkout.

```bash
sh scripts/generate-secrets.sh
```

This creates `.env` from `.env.example` (mode 600) and fills `POSTGRES_PASSWORD`, `JWT_SECRET`, `S3_ACCESS_KEY` and `S3_SECRET_KEY` with random values. It never overwrites values that are already set. Review the other settings in `.env`. The most important ones:

| Variable | Meaning |
|----------|---------|
| `LONOSYNC_DOMAIN` | Your domain, only for the bundled Caddy. |
| `REGISTRATION_ENABLED` | `false` disables sign-up entirely (the first-admin setup code still works). |
| `STORAGE_QUOTA_BYTES` / `PREMIUM_QUOTA_BYTES` | Default quotas on first start; later changed in the admin panel. |
| `ADMIN_USERNAME` | Optional: promote this existing account to admin on start. |
| `S3_*` | Point to an external S3 service instead of the bundled RustFS. The bundled storage then keeps running unused. |

Keep `.env` private and back it up: without `POSTGRES_PASSWORD` and the S3 keys you cannot reach your data, and a new `JWT_SECRET` logs every device out.

## 3. Start

With the bundled Caddy (ports 80 and 443 must be free and reachable from the internet, and `LONOSYNC_DOMAIN` must resolve to the host):

```bash
docker compose --profile caddy up --build -d --wait
```

Or without Caddy, for local testing or behind your own reverse proxy (see below). LonoSync listens on `127.0.0.1:8787` (change with `LONOSYNC_PORT` and `LONOSYNC_BIND`) and serves the web app, the API and the WebSocket there; for a quick local test open `http://127.0.0.1:8787`:

```bash
docker compose up --build -d --wait
```

The server initializes the database from `schema.sql` only when the `users` table is absent. Check that everything is up:

```bash
docker compose ps
curl -fsS http://127.0.0.1:8787/api/health     # {"ok":true}
```

## 4. Create the first admin

New accounts always need an invite code. On a fresh install there is no admin yet, so the server prints a one-time **setup code** to its log on every start until an admin exists:

```bash
docker compose logs lonosync | grep "setup code"
```

Open `https://your-domain/` (or your proxy address), click **Create account**, enter a username, a password and the setup code as the invite code. That account becomes the admin; the code is void afterwards. A restart before that prints a new code (the old one stops working).

Alternatively set `ADMIN_USERNAME` to an account name: on the next start that account (if it exists and no admin exists yet) is promoted.

As admin, create invite codes for other users in the admin panel of the web app.

## 5. Connect Obsidian

Install the LonoSync plugin, open its settings and enter your server address (`https://your-domain`), then sign in with the account from step 4. The plugin connects to `/api` and the WebSocket endpoint `/ws` on that address.

## Reverse proxy

LonoSync serves everything on one address: the web app calls `/api/...` relative to the page and the plugin connects to `/api` and `/ws` on the same address, so the same image works under any domain without rebuilding. Your proxy forwards everything to `127.0.0.1:8787`. It must allow request bodies of at least 16 MB and pass WebSocket upgrades on `/ws` (a long-lived connection). The server sets the security headers (Content-Security-Policy, `X-Content-Type-Options`, `Referrer-Policy`) itself.

The proxy must forward `X-Forwarded-For`. The server uses the forwarded IP for rate limits. `TRUST_PROXY` defaults to `loopback, linklocal, uniquelocal`. On shared networks, restrict it to a comma-separated list of trusted proxy IPs or CIDR ranges.

**Caddy** on the host (the bundled `deploy/Caddyfile` does the same inside Compose; Caddy handles WebSocket upgrades on its own):

```caddyfile
sync.example.com {
	header {
		Strict-Transport-Security "max-age=31536000"
	}
	request_body {
		max_size 16MB
	}
	reverse_proxy 127.0.0.1:8787
}
```

**nginx** (TLS settings omitted):

```nginx
server {
    listen 443 ssl;
    server_name sync.example.com;
    client_max_body_size 16m;

    location = /ws {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Without the `Upgrade`/`Connection` headers the WebSocket handshake fails and devices cannot sync, while the web app's pages still load. A short `proxy_read_timeout` causes frequent reconnects.

## Update

1. Back up (see below).
2. Check out the new release (`git fetch --tags && git checkout <version>`).
3. Run `docker compose up --build -d --wait` with the same profile used at installation. Check `docker compose logs -f lonosync`.

## Backup

A complete backup consists of the PostgreSQL database, the object storage bucket and your `.env`. Keep backups outside the repository folder, for example in `/var/backups/lonosync`. Stop the server for the backup so that database and bucket match exactly:

```bash
BACKUP=/var/backups/lonosync
mkdir -p "$BACKUP"
docker compose stop lonosync
```

Database:

```bash
docker compose exec -T postgres pg_dump -U lonosync -d lonosync -Fc > "$BACKUP/lonosync-$(date +%F).dump"
```

Bucket with the bundled RustFS (short downtime of the storage keeps the copy consistent):

```bash
docker compose stop s3
docker run --rm -v lonosync_s3-data:/data:ro -v "$BACKUP":/backup alpine \
  tar czf /backup/lonosync-s3-$(date +%F).tgz -C /data .
docker compose start s3
```

(`lonosync_` is the Compose project name; check with `docker volume ls`.) For an external S3 service use its own snapshot feature or copy the bucket with a tool such as rclone (`rclone sync remote:lonosync "$BACKUP/lonosync-s3"`).

Then start the server again:

```bash
docker compose start lonosync
```

Restore into a fresh stack:

```bash
BACKUP=/var/backups/lonosync
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U lonosync -d lonosync --clean --if-exists < "$BACKUP/lonosync-2026-12-20.dump"
docker compose stop s3
docker run --rm -v lonosync_s3-data:/data -v "$BACKUP":/backup alpine \
  sh -c 'find /data -mindepth 1 -delete && tar xzf /backup/lonosync-s3-2026-12-20.tgz -C /data'
docker compose up -d   # add --profile caddy if you use the bundled Caddy
```

## Operations notes

- **One LonoSync process** per database and bucket. Storage locks are local to that process, so do not scale it to several replicas. Stop the server before running garbage collection by hand (`docker compose run --rm lonosync npm run cli:gc`).
- **Logs:** `docker compose logs -f lonosync`. The server logs JSON lines.
- **Garbage collection** of unreferenced chunks and old deletion markers runs hourly inside the server.
- **Ports:** only the proxy needs to be reachable from outside. PostgreSQL and the storage are not published by `docker-compose.yml`.
- **Disable sign-up** after inviting everyone with `REGISTRATION_ENABLED=false` and `docker compose up -d`.
