#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == '--isolated' ]]; then
  [[ $# == 5 ]]
  trusted="$2"; source="$3"; outside="$4"; mode="$5"
  [[ "$(readlink /proc/self/ns/net)" != "$outside" && "$(id -u)" != 0 ]]
  [[ "$(awk 'NR>2 {n++} END {print n+0}' /proc/net/dev)" == 1 ]]
  grep -q 'lo:' /proc/net/dev
  ip link set dev lo up
  ip -o link show lo | grep -q '<LOOPBACK,UP,LOWER_UP>'
  [[ "$(awk 'NR>1 {n++} END {print n+0}' /proc/net/route)" == 0 ]]
  [[ "$(awk '$NF!="lo" {n++} END {print n+0}' /proc/net/ipv6_route)" == 0 ]]
  if timeout 5s getent ahosts witness.invalid >/dev/null; then
    echo 'HOLD: unexpected name resolution'; exit 1
  fi
  echo 'ISOLATION PASS: separate namespace, loopback only, no external routes'
  if [[ "$mode" == preflight ]]; then exit 0; fi
  [[ "$mode" == actual ]]
  cd "$source"
  python3 -B "$trusted/verification/pr140-hosted-keyboard/verify.py" --check-copy "$source"
  python3 -B "$trusted/verification/pr140-hosted-keyboard/verify.py" --enable-sandbox "$source"
  python3 -B "$trusted/verification/pr140-hosted-keyboard/verify.py" --check-sandbox-copy "$source"
  [[ "$(node --version)" == v24.24.0 ]]
  [[ "$(node -p 'require("./apps/web/node_modules/vite/package.json").version')" == 8.4.6 ]]
  [[ "$(python3 -m playwright --version)" == 'Version 1.62.0' ]]
  "$CHROME" --version
  [[ "$(sha256sum "$CHROME" | cut -d ' ' -f1)" == 0b20b130e7edd9dd51873be867761295fe0cfad490c2b9a64f95bd3cfc08fa71 ]]
  echo 'RUN: exact contributor test.mjs --keyboard with disposable keyboard.py sandbox-only adaptation'
  set +e
  timeout --kill-after=10s 120s node verification/category-swatches/test.mjs --keyboard
  status=$?
  set -e
  printf 'KEYBOARD_HARNESS_EXIT=%s\n' "$status"
  [[ "$status" == 0 ]]
  echo 'KEYBOARD WITNESS PASS: sandbox-adapted witness exited 0, no deploy authority'
  exit 0
fi
[[ $# == 2 ]]
trusted="$1"; candidate="$2"
[[ "$GITHUB_REPOSITORY:$GITHUB_EVENT_NAME:$GITHUB_REF:$GITHUB_RUN_ATTEMPT" == 'altsun/relationships:push:refs/heads/mana/rel140-keyboard-witness-f89f184:1' ]]
[[ "$(git -C "$trusted" rev-parse HEAD)" == "$GITHUB_SHA" ]]
[[ "$(git -C "$trusted" rev-parse HEAD^)" == '0670836526a5503bbcd5500cf4b039cbc25c20d5' ]]
[[ -z "$(git -C "$trusted" status --porcelain)" ]]
python3 -B "$trusted/verification/pr140-hosted-keyboard/verify.py" --offline "$trusted"
python3 -B -O "$trusted/verification/pr140-hosted-keyboard/verify.py" --offline "$trusted"
scratch="$(mktemp -d "$RUNNER_TEMP/pr140-witness.XXXXXXXX")"
mkdir -m 700 "$scratch/home" "$scratch/tmp" "$scratch/browsers" "$scratch/store"
python3 -B "$trusted/verification/pr140-hosted-keyboard/verify.py" --stage "$candidate" "$scratch/source"
outside="$(readlink /proc/self/ns/net)"
# Fail before network provisioning if the host cannot provide isolated loopback.
unshare --user --map-current-user --net -- env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$scratch/home" bash "$trusted/verification/pr140-hosted-keyboard/run.sh" --isolated "$trusted" "$scratch/source" "$outside" preflight
export NODE_PATH=''
path="$PATH"
home="$scratch/home"
env -i PATH="$path" HOME="$home" XDG_CONFIG_HOME="$home" XDG_CACHE_HOME="$home" NPM_CONFIG_USERCONFIG=/dev/null NPM_CONFIG_REGISTRY=https://registry.npmjs.org/ NPM_CONFIG_FETCH_RETRIES=0 CI=1 npm install --prefix "$scratch/pnpm" --ignore-scripts --no-save --no-package-lock --no-fund --no-audit pnpm@11.25.0
pnpm="$scratch/pnpm/node_modules/.bin/pnpm"
[[ "$("$pnpm" --version)" == '11.25.0' ]]
(
  cd "$scratch/source"
  env -i PATH="$path" HOME="$home" XDG_CONFIG_HOME="$home" XDG_CACHE_HOME="$home" NPM_CONFIG_USERCONFIG=/dev/null NPM_CONFIG_REGISTRY=https://registry.npmjs.org/ NPM_CONFIG_FETCH_RETRIES=0 CI=1 "$pnpm" --filter web install --frozen-lockfile --ignore-scripts --store-dir "$scratch/store" --config.fetch-retries=0
)
python3 -m venv "$scratch/pw"
py="$scratch/pw/bin/python"
env -i PATH="$path" HOME="$home" PIP_CONFIG_FILE=/dev/null PIP_DISABLE_PIP_VERSION_CHECK=1 "$py" -m pip --isolated install --index-url https://pypi.org/simple --retries 0 --only-binary=:all: --require-hashes --no-deps -r "$trusted/verification/pr140-hosted-keyboard/requirements.txt"
"$py" -m pip check
env -i PATH="$path" HOME="$home" PLAYWRIGHT_BROWSERS_PATH="$scratch/browsers" "$py" -m playwright install chromium
chrome="$scratch/browsers/chromium-1234/chrome-linux64/chrome"
[[ -x "$chrome" ]]
[[ "$(sha256sum "$chrome" | cut -d ' ' -f1)" == 0b20b130e7edd9dd51873be867761295fe0cfad490c2b9a64f95bd3cfc08fa71 ]]
unshare --user --map-current-user --net -- env -i PATH="$scratch/pw/bin:$path:/usr/sbin:/sbin" HOME="$home" XDG_CONFIG_HOME="$home" XDG_CACHE_HOME="$home" TMPDIR="$scratch/tmp" PYTHONDONTWRITEBYTECODE=1 PLAYWRIGHT_BROWSERS_PATH="$scratch/browsers" CHROME="$chrome" bash "$trusted/verification/pr140-hosted-keyboard/run.sh" --isolated "$trusted" "$scratch/source" "$outside" actual
