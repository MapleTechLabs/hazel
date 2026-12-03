#!/usr/bin/env bash
# Builds the native app (`Hazel/`) for the simulator, no install. Signed to run locally (ad hoc), so
# the app and its extensions carry their entitlements: the simulator gives the App Group's container
# (the widget's inbox) only to a binary that has it:
#   build/derived/Build/Products/Debug-iphonesimulator/Hazel.app
set -euo pipefail
cd "$(dirname "$0")/.."
bun run build:hazel >/dev/null
mkdir -p build/effect-ui build/fonts
bun scripts/export-icons.ts build/icons/Icons.xcassets >/dev/null
python3 scripts/fonts.py >/dev/null
xcodegen generate --quiet
xcodebuild -project Hazel.xcodeproj -scheme Hazel -configuration Debug \
	-destination 'generic/platform=iOS Simulator' -derivedDataPath build/derived CODE_SIGN_IDENTITY=- \
	-quiet build
