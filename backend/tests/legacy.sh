#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
db="leadms_fixture_$$"
docker compose exec -T leadms-db createdb -U leadms "$db"
trap 'docker compose exec -T leadms-db dropdb -U leadms "$db"' EXIT
psql_local() { docker compose exec -T leadms-db psql -v ON_ERROR_STOP=1 -U leadms -d "$db"; }
psql_local <src/migrations/001-baseline.sql
psql_local <tests/legacy.sql
export DATABASE_URL="" DB_NAME="$db" DB_HOST=127.0.0.1 DB_PORT=5433 DB_USER=leadms DB_PASSWORD=leadms
npm run migrate
npm run migrate
psql_local <tests/legacy-check.sql
