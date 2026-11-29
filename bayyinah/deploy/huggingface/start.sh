#!/usr/bin/env bash
# BAYYINAH all-in-one runtime for a Hugging Face Docker Space (or any single container):
# PostgreSQL + Redis + API + worker + website. Free Spaces have no persistent disk, so the
# database is wiped on restart; per-boot secrets are therefore acceptable (set Space secrets
# BAYYINAH_SECRET_KEY / BAYYINAH_STORAGE_ENCRYPTION_KEY to override).
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
DATA="${BAYYINAH_DATA_DIR:-$HOME/data}"
PORT="${PORT:-7860}"
REDIS_PORT="${BAYYINAH_REDIS_PORT:-6379}"
mkdir -p "$DATA/storage" "$DATA/tmp"

rand() { python -c "$1"; }
export BAYYINAH_ENV=production
export BAYYINAH_SECRET_KEY="${BAYYINAH_SECRET_KEY:-$(rand 'import secrets;print(secrets.token_urlsafe(48))')}"
export BAYYINAH_STORAGE_ENCRYPTION_KEY="${BAYYINAH_STORAGE_ENCRYPTION_KEY:-$(rand 'import os,base64;print(base64.b64encode(os.urandom(32)).decode())')}"
HOST="${SPACE_HOST:-localhost:$PORT}"                       # Hugging Face sets SPACE_HOST
export BAYYINAH_PUBLIC_BASE_URL="${BAYYINAH_PUBLIC_BASE_URL:-https://$HOST}"
export BAYYINAH_CORS_ORIGINS="${BAYYINAH_CORS_ORIGINS:-[\"https://$HOST\"]}"
export BAYYINAH_DATABASE_URL="postgresql+psycopg://bayyinah@/bayyinah?host=$DATA"
export BAYYINAH_REDIS_URL="redis://127.0.0.1:$REDIS_PORT/0"
export BAYYINAH_COOKIE_SECURE="${BAYYINAH_COOKIE_SECURE:-true}"
export BAYYINAH_EXPOSE_DOCS=false
export BAYYINAH_TRUSTED_PROXY_HOPS="${BAYYINAH_TRUSTED_PROXY_HOPS:-1}"  # the website proxy passes X-Forwarded-For through
export BAYYINAH_STORAGE_LOCAL_ROOT="$DATA/storage" BAYYINAH_TEMP_DIR="$DATA/tmp"
export BAYYINAH_INFERENCE_THREADS="${BAYYINAH_INFERENCE_THREADS:-2}"
export BAYYINAH_WORKER_MEMORY_LIMIT_MB="${BAYYINAH_WORKER_MEMORY_LIMIT_MB:-12000}"
# Shared public demo behind proxies: generous per-IP limits (per-account limits are unchanged).
export BAYYINAH_RL_REGISTER_PER_HOUR_IP="${BAYYINAH_RL_REGISTER_PER_HOUR_IP:-60}"
export BAYYINAH_RL_LOGIN_PER_MINUTE_IP="${BAYYINAH_RL_LOGIN_PER_MINUTE_IP:-120}"

PGBIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
if [ ! -s "$DATA/pg/PG_VERSION" ]; then
  "$PGBIN/initdb" -D "$DATA/pg" -U bayyinah --auth=trust -E UTF8 --locale=C.UTF-8 >/dev/null
fi
"$PGBIN/pg_ctl" -D "$DATA/pg" -o "-c listen_addresses='' -k $DATA" -l "$DATA/pg.log" -w start
"$PGBIN/createdb" -h "$DATA" -U bayyinah bayyinah 2>/dev/null || true
redis-server --daemonize yes --save '' --appendonly no --bind 127.0.0.1 --port "$REDIS_PORT" --dir "$DATA"

cd "$APP_DIR"
alembic -c alembic.ini upgrade head
uvicorn bayyinah_api.main:app --host 127.0.0.1 --port 8000 &
python -m bayyinah_worker.main &
(cd apps/web && exec node_modules/.bin/next start --hostname 0.0.0.0 --port "$PORT") &
echo "BAYYINAH is starting on port $PORT (public URL: $BAYYINAH_PUBLIC_BASE_URL)"
wait -n
echo "a BAYYINAH process exited; stopping so the platform restarts the container" >&2
exit 1
