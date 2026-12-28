#!/usr/bin/env bash
# HazelUI's tests on the pinned simulator (phase 1.5):
#   bun run --cwd apps/ios test:hazelui [S0|S1|S2|S3|S4|S5|F]
#   bun run --cwd apps/ios test:hazelui --tags item,button
# No lane runs everything. A lane runs its own tests; snapshots only for the tags it owns.
# --tags draws only those tags' snapshots and runs no other test: for checking one component while working.
# HAZELUI_RECORD=1 writes snapshot references (Tests/HazelUITests/__snapshots__) instead of comparing.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
lane=""
tags=""
if [ "${1:-}" = "--tags" ]; then
	tags="${2:-}"
	[ -n "$tags" ] || { echo "--tags takes a comma-separated list, e.g. --tags item,button" >&2; exit 2; }
	[ "$#" -eq 2 ] || { echo "--tags takes one list and no lane" >&2; exit 2; }
	for tag in ${tags//,/ }; do
		[ -d "$here/../../packages/ui/src/conformance/fixtures/$tag" ] || { echo "no fixtures for tag $tag" >&2; exit 2; }
	done
else
	lane="${1:-}"
fi
# Override per parallel lane (same device type and runtime, so snapshots match): HAZELUI_SIM=hazel-ui-s1
SIM_NAME="${HAZELUI_SIM:-hazel-ui-ci}"
SIM_TYPE="com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro"
SIM_RUNTIME="com.apple.CoreSimulator.SimRuntime.iOS-26-4"

# The pinned simulator: iPhone 17 Pro on iOS 26.4, created when missing.
udid="$(xcrun simctl list devices -j | python3 -c "
import json, sys
devices = json.load(sys.stdin)['devices'].get('$SIM_RUNTIME', [])
print(next((d['udid'] for d in devices if d['name'] == '$SIM_NAME' and d['isAvailable']), ''))")"
if [ -z "$udid" ]; then
	udid="$(xcrun simctl create "$SIM_NAME" "$SIM_TYPE" "$SIM_RUNTIME")"
	echo "created $SIM_NAME ($udid)"
fi

only=()
case "$lane" in
	"") ;;
	S0) only=(-only-testing:HazelUITests/GoldenTests -only-testing:HazelUITests/RedrawTests -only-testing:HazelUITests/SnapshotTests) ;;
	S1 | S2) only=(-only-testing:HazelUITests/HostContractTests -only-testing:HazelUITests/SnapshotTests) ;;
	S3) only=(-only-testing:HazelUITests/SnapshotTests -only-testing:HazelUITests/OverlayPresentationTests) ;;
	S4) only=(-only-testing:HazelUITests/SnapshotTests -only-testing:HazelUITests/NavigationTests -only-testing:HazelUITests/RedrawTests) ;;
	S5) only=(-only-testing:HazelUITests/HostContractTests -only-testing:HazelUITests/SnapshotTests -only-testing:HazelUITests/G7Tests -only-testing:HazelUITests/HostedRowTests) ;;
	F) only=(-only-testing:HazelUITests/HostContractTests -only-testing:HazelUITests/GoldenTests) ;;
	*) echo "unknown lane $lane (S0 to S5, F, or none)" >&2; exit 2 ;;
esac
[ -z "$tags" ] || only=(-only-testing:HazelUITests/SnapshotTests/testConformanceSnapshots)

bash "$here/HazelUI/Bench/build-js.sh" >/dev/null
# Inter for the snapshots (the same TTFs the app bundles).
[ -f "$here/build/fonts/Inter-500.ttf" ] || python3 "$here/scripts/fonts.py" >/dev/null
cd "$here/HazelUI"
mkdir -p .build
log=".build/test-hazelui.log"
results=".build/test-hazelui.xcresult"
rm -rf "$results"
action=test

status=0
TEST_RUNNER_HAZELUI_CAPTURE="${HAZELUI_CAPTURE:-}" \
TEST_RUNNER_HAZELUI_LANES="${lane#F}" TEST_RUNNER_HAZELUI_TAGS="$tags" TEST_RUNNER_HAZELUI_RECORD="${HAZELUI_RECORD:-}" \
	xcodebuild "$action" -scheme HazelUI -destination "platform=iOS Simulator,id=$udid" \
	-derivedDataPath .build/xcode -resultBundlePath "$results" "${only[@]+"${only[@]}"}" >"$log" 2>&1 || status=$?
grep -E "HAZELUI_SNAPSHOT|error:|failed|Executed|passed after|\*\* (TEST|BUILD)" "$log" | grep -v "^\s*$" | tail -60 || true
[ "$status" -eq 0 ] || echo "xcodebuild exited $status; full log: apps/ios/HazelUI/$log"
# Still diagnose missing interactions if a separate image comparison failed. A --tags run has no probes.
[ -z "$tags" ] || exit "$status"
case "$lane" in
	""|S1|S2|S5|F)
		if ! bun "$here/scripts/check-host-probes.ts" "$results"; then
			if [ "$status" -eq 0 ]; then status=1; fi
		fi ;;
esac
exit "$status"
