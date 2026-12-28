# Deployment

Read this when deploying changes to dev or prod.

## Environments

- **Dev**: https://dev.simuciokas.uk — Linux VM, served from a Cloudflared tunnel pointing at `kestrel-dev.service` (localhost:5001). App dir `/var/www/app-dev/`. Hot environment for visual verification.
- **Prod**: https://simuciokas.uk — same VM, `kestrel-app.service` (localhost:5000), app dir `/var/www/app/`.

The port comes from `Kestrel:Endpoints` in each app dir's own `appsettings.json`; `--urls` is ignored. The repo's `appsettings.json` says 5001, so a prod deploy must not copy it over prod's as-is: prod would fail to bind (dev holds 5001) and restart every 10 s. Keep prod's endpoint at 5000.

Both units have `Restart=always`, so without sudo a restart is `kill -INT $(systemctl show -p MainPID --value kestrel-dev)`; systemd starts it again about 10 s later.

VM SSH host, user, and password live in Claude's auto-memory (`~/.claude/.../memory/dev_environment.md`) — kept out of this repo deliberately.

## Rule

Always deploy user-facing changes to dev as the final step of the change. See `~/.claude/.../memory/deploy_on_change.md`.

## Dev deploy flow

From the project root on Windows:

1. **Publish** the release build:
   ```powershell
   dotnet publish -c Release -o ./publish
   ```
2. **Bundle**:
   ```powershell
   tar -czf publish.tar.gz -C publish .
   ```
3. **Upload** to the VM's `/tmp/` (resolve `<user>` and `<vm-host>` from auto-memory):
   ```powershell
   pscp publish.tar.gz <user>@<vm-host>:/tmp/
   ```
4. **On the VM**, extract to a staging dir, rsync into the app dir (excluding the DB, user uploads and map tiles), fix ownership, restart:
   ```bash
   mkdir -p /tmp/publish-staging && tar -xzf /tmp/publish.tar.gz -C /tmp/publish-staging
   rsync -a --delete --exclude=app.db --exclude=app.db-shm --exclude=app.db-wal --exclude=uploads/ --exclude=map-tiles /tmp/publish-staging/ /var/www/app-dev/
   chown -R simas:simas /var/www/app-dev
   systemctl restart kestrel-dev
   ```
5. **Verify**:
   ```bash
   curl -sk -o /dev/null -w "%{http_code}\n" https://dev.simuciokas.uk/healthz
   ```

`--exclude=map-tiles` keeps the site's copies of the map tiles (see `map-pages.md`); without them the map falls back to the original host. The `--exclude=app.db*` and `--exclude=uploads/` are critical — `app.db` carries production-shaped suggestion + feedback data (plus its `-wal` + `-shm` sidecars from WAL mode), and `uploads/` holds user-submitted attachments. Both are now backed up via the daily snapshot script (see "Backups" below).

## Schema migrations on deploy

`SchemaMigrator.Run` executes once at boot (after DI is built, before endpoint mapping). It checks `SchemaVersion` and applies pending migrations in their own transactions. On a legacy DB (no `SchemaVersion` table), `BackfillFromExistingSchema` inspects `sqlite_master` / `pragma table_info` and marks pre-existing migrations as applied without re-running them.

This means a fresh deploy against the real prod DB is safe — versioning catches up automatically on first boot.

## Cloudflare in front

- **CDN**: Static assets cached by Cloudflare. Cache-busting via `asp-append-version` (`?v=<hash>`) — different hash = different URL = guaranteed fresh fetch. See `static-files.md`.
- **`robots.txt`**: The origin file in `wwwroot/robots.txt` is overridden at the edge by Cloudflare's "AI Scrapers" feature (Content-Signals robots.txt). The origin file is a fallback if that feature is ever disabled.
- **CF-Connecting-IP**: All client-IP resolution server-side uses this header. See `server.md`.
- **Tunnel**: dev.simuciokas.uk routes through cloudflared → localhost:5001 on the VM.

## Secrets

`appsettings.json` is checked in. The `Turnstile:SecretKey` placeholder is an empty string today — do NOT paste the real key there. When the time comes to enable Turnstile:

- **Dev (local)**: `dotnet user-secrets set "Turnstile:SecretKey" "<key>"` in the project dir. User Secrets live outside the repo (`%APPDATA%\Microsoft\UserSecrets\...` on Windows).
- **VM (dev + prod)**: add an `Environment=` line to the relevant systemd unit (`kestrel-dev.service`, `kestrel-app.service`):
  ```
  Environment=Turnstile__SiteKey=...
  Environment=Turnstile__SecretKey=...
  Environment=Turnstile__Enabled=true
  ```
  Double-underscores map to the colon-delimited config keys. Reload with `systemctl daemon-reload && systemctl restart kestrel-dev`.

`Turnstile:SiteKey` is safe to put in `appsettings.json` directly (it's public by design — embedded in the page widget). Only `SecretKey` and the `Enabled` flag belong outside the repo.

The same env-var pattern works for any future secret (e.g., a real `ConnectionStrings__DefaultConnection`).

## Backups

A daily snapshot of every `app.db` under `/var/www/{app-dev,app}` runs at 03:00 via `/etc/cron.d/simuciokas-backup`, which invokes `/opt/simuciokas-backup.sh`. Each run uses `sqlite3 ... .backup` (consistent snapshot even with active writes), writes to `/var/backups/simuciokas/{app-dev,app}-YYYYMMDD-HHMMSS.db` with mode 0600, and prunes anything older than 14 days. Output goes to `/var/log/simuciokas-backup.log`.

The script + cron entry are installed by `install-backup.sh` in the repo root — re-runnable. If you ever change retention or paths, edit the installer and re-run it; don't hand-edit the deployed files.

## What's still manual

- No GitHub Actions deploy workflow yet. Tracked.
- No Cloudflared health-check config pointing at `/healthz`. Tracked.
