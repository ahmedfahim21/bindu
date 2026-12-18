#!/usr/bin/env bash
# Exercise rollout and rollback against a disposable checkout, without Docker or AWS.
set -euo pipefail
script="$(cd "$(dirname "$0")" && pwd)/rollout.sh"
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
cd "$fixture"
sed "s|^config=/run/bindu/deploy.env$|config=$fixture/deploy.env|" "$script" > rollout.sh
script="$fixture/rollout.sh"
echo existing > deploy.env
chmod 600 deploy.env
export log="$fixture/events"
git init -q source
cd source
git config user.email fixture@example.com
git config user.name Test
mkdir -p deploy apps/web
echo 'echo smoke >> "$log"' > deploy/smoke-production.sh
echo 'echo full >> "$log"' > deploy/deploy-host.sh
git add .
git commit -qm initial
old=$(git rev-parse HEAD)
echo changed > apps/web/page.tsx
git add .
git commit -qm web
web=$(git rev-parse HEAD)
echo 'echo rendered > "$config"' > deploy/prepare-env.py
git add deploy/prepare-env.py
git commit -qm renderer
renderer=$(git rev-parse HEAD)
echo 'exit 1' >> deploy/smoke-production.sh
git commit -qam broken
broken=$(git rev-parse HEAD)
git checkout -q --detach "$old"

# Stub host prerequisites only. The checkout and smoke scripts are real.
id() { echo 0; }
mountpoint() { return 0; }
stat() { echo 600; }
python3() {
  test "$1" = deploy/prepare-env.py
  echo refresh >> "$log"
  source "$1"
}
grep() { return 1; }
docker() { echo "$*" >> "$log"; }
export -f id mountpoint stat python3 grep docker
echo "$web" > .git/FETCH_HEAD
if bash "$script" "$broken"; then exit 1; fi
test ! -e "$log"
bash "$script" "$web"
test "$(git rev-parse HEAD)" = "$web"
command grep -q 'up --build --no-deps .* web' "$log"
test "$(cat "$fixture/deploy.env")" = existing
echo "$broken" > .git/FETCH_HEAD
if bash "$script" "$broken"; then exit 1; fi
test "$(git rev-parse HEAD)" = "$web"
command grep -q '^full$' "$log"
command grep -q 'tag bindu-api:previous bindu-api:latest' "$log"
command grep -q 'tag bindu-web:previous bindu-web:latest' "$log"
command grep -q 'up --no-build --wait' "$log"
test "$(command grep -c '^smoke$' "$log")" = 3
# Failed deployment restores the previous environment. A good retry keeps the new one.
test "$(cat "$fixture/deploy.env")" = existing
test "$(command grep -c '^refresh$' "$log")" = 1
echo "$renderer" > .git/FETCH_HEAD
bash "$script" "$renderer"
test "$(cat "$fixture/deploy.env")" = rendered
test "$(command grep -c '^refresh$' "$log")" = 2
test -z "$(find "$fixture" -name 'deploy.env.*')"
echo 'Rollout checks passed.'
