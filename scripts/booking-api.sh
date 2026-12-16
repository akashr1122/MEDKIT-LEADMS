#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export BOOKING_SITE_SECRET="$(cd backend && node -e 'require("dotenv").config(); process.stdout.write(process.env.BOOKING_SITE_SECRET||"")')"
[[ ${#BOOKING_SITE_SECRET} -ge 32 ]] || { echo 'Set BOOKING_SITE_SECRET in backend/.env'; exit 1; }
erp="${MEDKIT_ERP_DIR:-../../MEDKIT-ERP}"
docker compose up -d leadms-db
pg() { docker compose exec -T leadms-db "$@"; }
until pg pg_isready -U leadms -d medkit_leadms >/dev/null; do sleep 1; done
if ! pg psql -U leadms -d medkit_leadms -Atc "select 1 from pg_database where datname='medkit_booking_preview'" | grep -qx 1; then
  pg createdb -U leadms medkit_booking_preview
fi
if ! pg psql -U leadms -d medkit_booking_preview -Atc "select 1 from pg_tables where tablename='DemoBooking'" | grep -qx 1; then
  cat "$erp"/prisma/migrations/*demo_book*/migration.sql | pg psql -U leadms -d medkit_booking_preview -v ON_ERROR_STOP=1 -1
fi
export LMS_WEBHOOK_SECRET="$(cd backend && node -e 'require("dotenv").config(); process.stdout.write(process.env.LMS_WEBHOOK_SECRET||"")')"
export NODE_ENV=test DATABASE_URL=postgresql://leadms:leadms@127.0.0.1:5433/medkit_booking_preview
export LMS_WEBHOOK_URL=http://127.0.0.1:5001/api/integrations/website-leads
cd "$erp"
exec ./node_modules/.bin/tsx scripts/local-booking-preview.ts
