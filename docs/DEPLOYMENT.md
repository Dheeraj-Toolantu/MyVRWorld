# Deployment and operations

The container setup was written but not run where this was made, because no Docker daemon was available. The same build was run directly with PostgreSQL 16 and Redis. Try the container on a test machine first.

## Start a server

1. Copy `.env.example` to `.env` and fill in `JWT_SECRET` and `POSTGRES_PASSWORD`.
2. Start it:

```bash
docker compose up -d --build
```

3. Put a reverse proxy with a real TLS certificate in front, pass WebSocket upgrades for `/ws`, and set `TRUST_PROXY=1`. VR needs HTTPS. Let it pass request bodies of up to 30 MB, for shared videos.
4. Close port 8080 to the outside, so that nobody can bypass the proxy.
5. Use encrypted disks for the database and its backups.

Database migrations run at start-up, each in its own transaction.

Run exactly one `app` container. The realtime hub keeps zones in memory, so a second copy would be a separate city.

## Real World maps

The server needs outgoing HTTPS to `tiles.openfreemap.org`. Behind a proxy, also set `NODE_USE_ENV_PROXY=1`.

| Setting | Default | Meaning |
|---|---|---|
| `WORLD_TILES` | `https://tiles.openfreemap.org/planet` | TileJSON address of any OpenMapTiles source, or `off` |
| `WORLD_CACHE_MB` | `500` | Disk space for tiles in `DATA_DIR/tiles`. The folder can be deleted at any time |

OpenFreeMap is free and promises no uptime. Host the tiles yourself before a large launch.

## Shared photos and videos

They are files in `DATA_DIR/media`, which Docker keeps in the `files` volume. `MEDIA_MB_PER_PLAYER` (default `300`) limits what one player can store. Watch the free disk space.

## Watch it

- `/healthz` answers 200 when the database and Redis work.
- `/metrics` reports players, tick time, corrections, errors and memory. Alert when `vv_tick_ms` stays above 50 or errors rise.
- The team page `/admin.html` shows unusual earnings and any wallet that disagrees with its ledger.

## Back up

```bash
docker compose exec -T db pg_dump -U virtualverse -Fc virtualverse > virtualverse-$(date +%F-%H%M).dump
```

```bash
docker compose cp app:/data/media ./media-backup
```

Run both at least daily, keep 14 days, and store copies on another machine. Redis holds only short-lived data. For the built-in database, stop the server and copy the `.data` folder.

## Restore

This replaces the live data, so take a fresh backup first. `BACKUP.dump` is the file to restore.

```bash
docker compose stop app
```

```bash
docker compose exec -T db pg_restore -U virtualverse -d virtualverse --clean --if-exists --single-transaction < BACKUP.dump
```

```bash
docker compose start app
```

If the files were lost too, put them back and give them to the app's user:

```bash
docker compose cp ./media-backup/. app:/data/media
```

```bash
docker compose exec -u root app chown -R node:node /data/media
```

Then check the Economy page: every wallet should match its ledger.

## Roll back a release

1. Take a backup before every release, and tag each release in git.
2. Check out the previous tag and run `docker compose up -d --build`.
3. Migrations only move forward. If the release added one that the old version cannot use, restore the backup taken before the release. Anything players did since then is lost, so prefer a forward fix when wallets are correct.
