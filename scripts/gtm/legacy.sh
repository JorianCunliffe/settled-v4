#!/usr/bin/env bash
set -euo pipefail
dir=$GTM_LOCAL
[[ "$PWD" = "$dir/app" && "$dir" =~ ^/.+/coverage/settled-gtm\.[a-zA-Z0-9]{8}$ && -z "${DATABASE_URL:-}" ]] || exit 2
logs=$dir/logs
export DEMO_SIGN_IN=true DEMO_MODE=false
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3187 > "$logs/demo.log" 2>&1 &
demo=$!
trap 'kill "$demo" || true' EXIT
origin=http://127.0.0.1:3187
for i in {1..50};do
 kill -0 "$demo"
 if curl -sf "$origin/api/auth/session" >/dev/null;then break;fi
 sleep .2
done
kill -0 "$demo"
step disabled node scripts/gtm/disabled.cjs
step ui-sale node scripts/test-sale.cjs "$origin" &
sale=$!
for name in campaigns seller-ratings direct-sale integrations bridge-ui; do
 arg=$origin
 if [[ "$name" = seller-ratings ]];then arg=--local; fi
 step "ui-$name" node "scripts/test-$name.cjs" "$arg" || :
done
wait "$sale"
