#!/usr/bin/env bash
# Builds the native app (`Hazel/`) for the simulator, no install:
#   build/derived/Build/Products/Debug-iphonesimulator/Hazel.app
set -euo pipefail
cd "$(dirname "$0")/.."
bun run build:hazel >/dev/null
mkdir -p build/effect-ui build/fonts
bun scripts/export-icons.ts build/icons/Icons.xcassets >/dev/null
python3 scripts/fonts.py >/dev/null
xcodegen generate --quiet
xcodebuild -project Hazel.xcodeproj -scheme Hazel -configuration Debug \
	-destination 'generic/platform=iOS Simulator' -derivedDataPath build/derived CODE_SIGNING_ALLOWED=NO \
	-quiet build
