#!/usr/bin/env bash
# Runs the whole suite against a throwaway PostgreSQL 16 and Redis, then removes them.
set -euo pipefail
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1)}
DIR=$(mktemp -d); PORT=${PG_PORT:-55432}; RPORT=${REDIS_PORT:-56379}
AS=(); if [ "$(id -u)" = 0 ]; then chown postgres "$DIR"; AS=(runuser -u postgres --); fi
REDIS_PID=
cleanup() { "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; [ -n "$REDIS_PID" ] && kill "$REDIS_PID" 2>/dev/null || true; rm -rf "$DIR"; }
trap cleanup EXIT
"${AS[@]}" "$BIN/initdb" -D "$DIR/data" -A trust -U postgres >/dev/null
"${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=127.0.0.1" -l "$DIR/log" -w start >/dev/null
redis-server --port "$RPORT" --save '' --appendonly no --bind 127.0.0.1 >/dev/null & REDIS_PID=$!
export TEST_DATABASE_URL="postgres://postgres@127.0.0.1:$PORT/postgres" TEST_REDIS_URL="redis://127.0.0.1:$RPORT"
if [ $# -gt 0 ]; then "$@"; else npx vitest run; fi
