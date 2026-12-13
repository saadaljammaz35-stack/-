#!/usr/bin/env bash
# نسخة احتياطية كاملة لقاعدة تسنّد (بيانات + سياسات العزل + الصلاحيات) بصيغة pg_dump المضغوطة.
# الاستخدام: bash infrastructure/scripts/backup.sh [--test] [--out DIR]
# الاتصال: PG_ADMIN_URL (مشرف أو دور يتجاوز RLS للقراءة)، وإلا: runuser -u postgres
# الملف الناتج: backups/tasanad-<db>-<UTC>.dump + ملف .sha256 بجانبه
set -euo pipefail
cd "$(dirname "$0")/../.."

DB="tasanad"
OUT="backups"
while [ $# -gt 0 ]; do
  case "$1" in
    --test) DB="tasanad_test" ;;
    --out) OUT="$2"; shift ;;
    *) echo "خيار غير معروف: $1" >&2; exit 2 ;;
  esac
  shift
done

mkdir -p "$OUT"
chmod 700 "$OUT"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="${OUT}/tasanad-${DB}-${STAMP}.dump"

if [ -n "${PG_ADMIN_URL:-}" ]; then
  pg_dump --format=custom --compress=6 --no-password --dbname="${PG_ADMIN_URL%/*}/${DB}" --file="$FILE"
else
  # pg_dump يكتب كمستخدم postgres؛ نوجه المخرج عبر stdout حتى يبقى الملف ملك المستخدم الحالي
  runuser -u postgres -- pg_dump --format=custom --compress=6 --dbname="$DB" > "$FILE"
fi
chmod 600 "$FILE"
sha256sum "$FILE" | awk '{print $1}' > "${FILE}.sha256"
SIZE=$(du -h "$FILE" | cut -f1)
echo "✓ نسخة احتياطية: $FILE ($SIZE)"
echo "$FILE"
