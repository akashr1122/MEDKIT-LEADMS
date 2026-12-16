#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export BOOKING_SITE_SECRET="$(cd backend && node -e 'require("dotenv").config(); process.stdout.write(process.env.BOOKING_SITE_SECRET||"")')"
[[ ${#BOOKING_SITE_SECRET} -ge 32 ]] || { echo 'Set BOOKING_SITE_SECRET in backend/.env'; exit 1; }
site="$(cd "${MEDKIT_SITE_DIR:-../../MEDKIT}" && pwd)"
test -x "$site/node_modules/.bin/next"
preview="$(mktemp -d "${TMPDIR:-/tmp}/medkit-site.XXXXXXXX")"
trap 'rm -rf "$preview"' EXIT
cd "$site"
cp -R src public next.config.ts tsconfig.json postcss.config.mjs package*.json "$preview/"
ln -s "$site/node_modules" "$preview/node_modules"
cd "$preview"
cat > src/app/layout.tsx <<'LAYOUT'
import './globals.css'
export default function Preview({children}:{children:React.ReactNode}) {
  return <html lang="en"><body><div style={{background:'#173648',color:'white',fontSize:13,textAlign:'center',padding:8}}>Local booking preview · Test data only · Email disabled</div>{children}</body></html>
}
LAYOUT
export WATCHPACK_POLLING=1500 NEXT_TELEMETRY_DISABLED=1 ERP_API_URL=http://127.0.0.1:5101
./node_modules/.bin/next dev --webpack -H 127.0.0.1 -p 3200
