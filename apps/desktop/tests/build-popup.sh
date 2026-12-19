#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest=src-tauri/target/popup-smoke
mkdir -p "$dest"
(cd ../web && bunx vite build --config tests/popup.vite.mjs)
cp ../web/public/call-popup.html "$dest/"
bun run tauri build --debug --bundles app --config '{"identifier":"sh.hazel.popuptests","productName":"HazelPopupTests","bundle":{"createUpdaterArtifacts":false},"plugins":{"deep-link":{"desktop":{"schemes":["hazelpopuptests"]}}},"build":{"beforeBuildCommand":"","frontendDist":"target/popup-smoke"}}'
HAZEL_DEVTOOLS_PORT="$(node -e 'const s=require("node:net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
if [[ ! "$HAZEL_DEVTOOLS_PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( HAZEL_DEVTOOLS_PORT > 65535 )); then
  echo "No valid DevTools port for the isolated CEF profile" >&2
  exit 1
fi
export HAZEL_DEVTOOLS_PORT
scratch="$(mktemp -d)"
shell_pid=""
remove_profile() {
  # A final Chromium write can race a recursive unlink on macOS. Retry
  # only removal of this run's private tree, then surface a persistent error.
  local i
  for ((i=0; i<5; i++)); do
    rm -rf "$scratch" 2>/dev/null && return 0
    sleep 0.1
  done
  rm -rf "$scratch"
}
cleanup() {
  local result=$?
  if [[ -n "$shell_pid" ]]; then
    # CEF's network and renderer helpers can outlive the main process.
    local group="-$shell_pid"
    kill -TERM -- "$group" 2>/dev/null || true
    for ((i=0; i<30; i++)); do
      kill -0 -- "$group" 2>/dev/null || break
      sleep 0.1
    done
    if kill -0 -- "$group" 2>/dev/null; then kill -KILL -- "$group" 2>/dev/null || true; fi
    wait "$shell_pid" 2>/dev/null || true
  fi
  if ! remove_profile && [[ $result == 0 ]]; then result=1; fi
  exit "$result"
}
trap cleanup EXIT
ditto src-tauri/target/debug/bundle/macos/HazelPopupTests.app "$scratch/HazelPopupTests.app"
export HAZEL_CEF_TEST_PROFILE="$scratch/profile"
# Give the bundle its own process group, separate from the verifier and CI.
set -m
"$scratch/HazelPopupTests.app/Contents/MacOS/app" &
shell_pid=$!
set +m
node tests/verify-popup.mjs
