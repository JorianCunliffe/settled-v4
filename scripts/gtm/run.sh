#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
test "$(uname -sm)" = "Linux x86_64" && test "$(id -u)" != 0 || { echo "Use an unprivileged Linux x64 account"; exit 2; }
node -e 'if (+process.versions.node.split(".")[0]<22) process.exit(2)'
if env | grep -E '^(DATABASE_URL|POSTGRES[^=]*|PG(HOST|PORT|USER|DATABASE|PASSWORD|SERVICE)|OPS_[^=]*|BUYING_[^=]*|VERCEL[^=]*|AUTH_SECRET|TWILIO_[^=]*|RESEND_[^=]*|BLOB_READ_WRITE_TOKEN|GTM_LOCAL|NODE_OPTIONS)=' >/dev/null; then
 echo "Refusing inherited app, database or provider configuration. Use a clean shell."; exit 2
fi
git diff --quiet HEAD || { echo "Commit tracked changes first. The runner tests HEAD."; exit 2; }
lab=off
if (( $# ));then
 [[ $# = 1 && "$1" = --ops-lab ]] || exit 2
 lab=local
fi
umask 077
mkdir -p coverage
root=$(mktemp -d "$PWD/coverage/settled-gtm.XXXXXXXX")
sha=$(git rev-parse HEAD)
echo "Testing $sha in $root"
mkdir "$root"/{app,logs,tmp,home}
git archive "$sha" | tar -x -C "$root/app"
cd "$root/app"
if find . -name '.env*' ! -name '*.example' | grep . >/dev/null; then echo "Refusing dotenv"; exit 2; fi
for path in . gateway scripts/gtm; do
 (cd "$path"; npm ci --ignore-scripts --no-audit --no-fund) >> "$root/logs/install.log" 2>&1
done
exec env -i PATH="$PATH" HOME="$root/home" TMPDIR="$root/tmp" LANG=C.UTF-8 TZ=Australia/Brisbane NEXT_TELEMETRY_DISABLED=1 GTM_LOCAL="$root" GTM_SHA="$sha" GTM_LAB="$lab" bash scripts/gtm/suite.sh
