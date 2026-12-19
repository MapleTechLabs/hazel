#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest=src-tauri/target/popup-smoke
mkdir -p "$dest"
(cd ../web && bunx vite build --config tests/popup.vite.mjs)
cp ../web/public/call-popup.html "$dest/"
bun run tauri build --debug --bundles app --config '{"identifier":"sh.hazel.popuptests","productName":"HazelPopupTests","bundle":{"createUpdaterArtifacts":false},"plugins":{"deep-link":{"desktop":{"schemes":["hazelpopuptests"]}}},"build":{"beforeBuildCommand":"","frontendDist":"target/popup-smoke"}}'
scratch="$(mktemp -d)"
ditto src-tauri/target/debug/bundle/macos/HazelPopupTests.app "$scratch/HazelPopupTests.app"
export HAZEL_CEF_TEST_PROFILE="$scratch/profile"
export HAZEL_DEVTOOLS_PORT="$(node -e 'const s=require("node:net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
"$scratch/HazelPopupTests.app/Contents/MacOS/app" &
shell_pid=$!
cleanup() {
  kill "$shell_pid" 2>/dev/null || true
  wait "$shell_pid" 2>/dev/null || true
  rm -rf "$scratch"
}
trap cleanup EXIT
node tests/verify-popup.mjs
