#!/usr/bin/env bash
# إعداد قاعدة البيانات المحلية لتسنّد: الأدوار الثلاثة، قاعدتا التطوير والاختبار، وملف .env بكلمات مرور عشوائية.
# الاستخدام: bash infrastructure/scripts/db-setup.sh [--reset]
# يتطلب صلاحية مشرف على PostgreSQL. افتراضيًا يستخدم: runuser -u postgres -- psql
# أو حدد PSQL_ADMIN="psql postgres://admin:pass@host:5432/postgres"
set -euo pipefail
cd "$(dirname "$0")/../.."

PSQL_ADMIN="${PSQL_ADMIN:-runuser -u postgres -- psql}"
DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
ENV_FILE=".env"

rand() { node -e "process.stdout.write(require('crypto').randomBytes(${1:-24}).toString('hex'))"; }
getenv() { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- || true; }

OWNER_PW="$(getenv TASANAD_DB_OWNER_PASSWORD)";       OWNER_PW="${OWNER_PW:-$(rand)}"
APP_PW="$(getenv TASANAD_DB_APP_PASSWORD)";           APP_PW="${APP_PW:-$(rand)}"
PLATFORM_PW="$(getenv TASANAD_DB_PLATFORM_PASSWORD)"; PLATFORM_PW="${PLATFORM_PW:-$(rand)}"

if [ "${1:-}" = "--reset" ]; then
  echo "↺ حذف قواعد البيانات المحلية وإعادة إنشائها"
  $PSQL_ADMIN -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS tasanad WITH (FORCE);" -c "DROP DATABASE IF EXISTS tasanad_test WITH (FORCE);"
fi

$PSQL_ADMIN -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tasanad_owner') THEN CREATE ROLE tasanad_owner LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tasanad_app') THEN CREATE ROLE tasanad_app LOGIN NOBYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tasanad_platform') THEN CREATE ROLE tasanad_platform LOGIN BYPASSRLS; END IF;
END \$\$;
ALTER ROLE tasanad_owner PASSWORD '${OWNER_PW}';
ALTER ROLE tasanad_app PASSWORD '${APP_PW}' NOBYPASSRLS NOSUPERUSER;
ALTER ROLE tasanad_platform PASSWORD '${PLATFORM_PW}' BYPASSRLS NOSUPERUSER;
SQL

for db in tasanad tasanad_test; do
  exists=$($PSQL_ADMIN -tAc "SELECT 1 FROM pg_database WHERE datname='${db}'")
  if [ "$exists" != "1" ]; then
    $PSQL_ADMIN -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE ${db} OWNER tasanad_owner ENCODING 'UTF8' TEMPLATE template0;"
    echo "✓ أنشئت قاعدة البيانات ${db}"
  fi
  $PSQL_ADMIN -v ON_ERROR_STOP=1 -q -d "$db" -c "REVOKE ALL ON SCHEMA public FROM PUBLIC; ALTER SCHEMA public OWNER TO tasanad_owner; GRANT CONNECT ON DATABASE ${db} TO tasanad_app, tasanad_platform;"
done

url() { echo "postgres://$1:$2@${DB_HOST}:${DB_PORT}/$3"; }

if [ ! -f "$ENV_FILE" ]; then cp .env.example "$ENV_FILE"; fi
set_env() {
  local k="$1" v="$2"
  if grep -qE "^${k}=" "$ENV_FILE"; then
    node -e "const fs=require('fs');const f='$ENV_FILE';const k=process.argv[1],v=process.argv[2];fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace(new RegExp('^'+k+'=.*$','m'),k+'='+v))" "$k" "$v"
  else echo "${k}=${v}" >> "$ENV_FILE"; fi
}
set_env TASANAD_DB_OWNER_PASSWORD "$OWNER_PW"
set_env TASANAD_DB_APP_PASSWORD "$APP_PW"
set_env TASANAD_DB_PLATFORM_PASSWORD "$PLATFORM_PW"
set_env DATABASE_URL_OWNER "$(url tasanad_owner "$OWNER_PW" tasanad)"
set_env DATABASE_URL_APP "$(url tasanad_app "$APP_PW" tasanad)"
set_env DATABASE_URL_PLATFORM "$(url tasanad_platform "$PLATFORM_PW" tasanad)"
set_env TEST_DATABASE_URL_OWNER "$(url tasanad_owner "$OWNER_PW" tasanad_test)"
set_env TEST_DATABASE_URL_APP "$(url tasanad_app "$APP_PW" tasanad_test)"
set_env TEST_DATABASE_URL_PLATFORM "$(url tasanad_platform "$PLATFORM_PW" tasanad_test)"
for k in SESSION_SECRET OTP_PEPPER DEVICE_TOKEN_PEPPER MOCK_PAYMENT_WEBHOOK_SECRET; do
  cur="$(getenv $k)"; if [ -z "$cur" ] || [[ "$cur" == change-me* ]]; then set_env "$k" "$(rand 32)"; fi
done
echo "✓ الأدوار وملف .env جاهزة (كلمات المرور عشوائية ومحفوظة محليًا فقط في .env)"
