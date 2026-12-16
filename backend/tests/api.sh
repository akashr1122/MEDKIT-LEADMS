#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
db="leadms_test_$$"
docker compose exec -T leadms-db createdb -U leadms "$db"
trap 'docker compose exec -T leadms-db dropdb -U leadms "$db"' EXIT
export DATABASE_URL="" DB_NAME="$db" DB_HOST=127.0.0.1 DB_PORT=5433 DB_USER=leadms DB_PASSWORD=leadms
npm run migrate
npm test -- --silent
export SHEET_AUTO_SYNC=off PORT=5187 BIND_HOST=127.0.0.1 LMS_WEBHOOK_SECRET=local-fixture-key
node src/server.js &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true; docker compose exec -T leadms-db dropdb -U leadms "$db"' EXIT
curl -fs --retry 5 --retry-connrefused --retry-delay 1 "http://127.0.0.1:$PORT/api/health" >/dev/null
kill -0 "$pid"
raw='{"id":"curl-test","fullName":"Sample","phone":"9000000311","startsAt":"2027-02-01T08:30:00Z","source":"popup","status":"PENDING"}'
ts=$(date +%s)
sig=$(printf '%s.%s' "$ts" "$raw" | openssl dgst -sha256 -hmac "$LMS_WEBHOOK_SECRET" | awk '{print $NF}')
send() {
 curl -sS -w '%{http_code}' -o /dev/null -H 'Content-Type: application/json' -H "X-Medkit-Timestamp: $ts" -H "X-Medkit-Signature: $1" --data-binary "$raw" "http://127.0.0.1:$PORT/api/integrations/website-leads"
}
test "$(send "$sig")" = 200
test "$(send "$sig")" = 200
test "$(send invalid)" = 401
echo 'Signed curl, replay and bad signature checks passed'
