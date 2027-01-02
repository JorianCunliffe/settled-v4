#!/usr/bin/env bash
set -euo pipefail
dir=$GTM_LOCAL
[[ "$PWD" = "$dir/app" && "$dir" =~ ^/.+/coverage/settled-gtm\.[a-zA-Z0-9]{8}$ && -z "${DATABASE_URL:-}" ]] || exit 2
test ! -e "$dir/db"
export NODE_PATH="$PWD/scripts/gtm/node_modules"
export AUTH_SECRET=$(node -p 'crypto.randomUUID()')
export NODE_OPTIONS="--require=$PWD/scripts/gtm/local.cjs"
bin=$NODE_PATH/@embedded-postgres/linux-x64/native/bin
node "$NODE_PATH/@embedded-postgres/linux-x64/scripts/hydrate-symlinks.js"
logs=$dir/logs
echo "$GTM_SHA" > "$dir/commit"
node scripts/gtm/chrome.mjs > "$dir/browser"
export CHROME_BIN=$(head -1 "$dir/browser")
export CHROME_ARGS=$(tail -1 "$dir/browser")
test -x "$CHROME_BIN"
node - <<'NODE'
const net=require("node:net");
for(const port of [3187,3429,3436,56387]){
 const srv=net.createServer();
 srv.listen(port,"127.0.0.1",()=>srv.close());
}
NODE
cleanup(){
 if [[ -n "${legacy:-}" ]];then wait "$legacy" || true;fi
 if [[ -e "$dir/db/postmaster.pid" ]];then "$bin/pg_ctl" -D "$dir/db" stop -m fast;fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
step(){
 local key=$1
 shift
 echo "Running $key"
 if timeout --kill-after=20 1100 "$@" > "$logs/$key.log" 2>&1; then
  echo "PASS $key" | tee -a "$dir/status"
 else
  echo "FAIL $key" | tee -a "$dir/status"
  tail -12 "$logs/$key.log"
  return 1
 fi
}
export -f step
# Stop the config walk at this snapshot, keeping all project lint rules.
node -e 'const f=".eslintrc.json";require("fs").writeFileSync(f,JSON.stringify({...require("./"+f),root:true}))'
step build node node_modules/next/dist/bin/next build
step types node node_modules/typescript/bin/tsc --noEmit
step lint node node_modules/next/dist/bin/next lint
bash scripts/gtm/legacy.sh &
legacy=$!
step gateway npm --prefix gateway test || :
for name in campaign-engine bridge bridge-transport bridge-roundtrip resend-events resend-oauth resend-setup resend-transport sandbox; do
 extra=()
 if [[ "$name" = bridge-roundtrip ]];then extra=(--smtp);fi
 step "$name" node --import tsx "scripts/test-$name.ts" "${extra[@]}" || :
done
pw=$(node -p 'crypto.randomUUID()')
echo "$pw" > "$dir/password"
"$bin/initdb" -D "$dir/db" -U tester --no-locale -E UTF8 -A scram-sha-256 --pwfile="$dir/password" > "$logs/init.log"
opts="-c unix_socket_directories='' -h 127.0.0.1 -p 56387"
"$bin/pg_ctl" -D "$dir/db" -l "$logs/db.log" -o "$opts" start
export DATABASE_URL="postgres://tester:$pw@127.0.0.1:56387/settled_test?sslmode=disable"
node - <<'NODE'
const db=new (require("pg").Client)({connectionString:process.env.DATABASE_URL.replace("settled_test","postgres")});
(async()=>{
 await db.connect();
 const [r]=(await db.query("show data_directory")).rows;
 require("node:assert/strict").equal(r.data_directory,process.env.GTM_LOCAL+"/db");
 await db.query("create database settled_test");
 await db.end()
})()
NODE
export BUYING_PASS=true BUYING_APPLE_ORIGIN=https://issuer.invalid BUYING_GOOGLE_ORIGIN=https://issuer.invalid
export BUYING_BROWSER=true BUYING_ENROL=true BUYING_COMPARE=true BUYING_ORDER=true
if step identity node --import tsx scripts/test-buying-identity.ts && step buying node --import tsx scripts/test-buying.ts;then
 "$bin/pg_ctl" -D "$dir/db" -l "$logs/db.log" -o "$opts" restart
 step restart node scripts/gtm/restart.cjs || :
 step operations node --import tsx scripts/test-ops.ts || :
fi
wait "$legacy" || echo 'FAIL legacy' >> "$dir/status"
legacy=
step tracker node scripts/gtm/tracker.cjs || :
node scripts/gtm/report.cjs
