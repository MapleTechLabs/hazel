#!/usr/bin/env bash
# Builds the native app (`Hazel/`) for iPhones, signed for the App Store as HazelChat (`hazel.app`),
# and uploads it to TestFlight with the `asc` CLI's stored credentials.
#   BUILD=3186.7 bash scripts/release.sh           (BUILD: above the app's latest TestFlight build)
#   PROFILE=… IDENTITY=… UPLOAD=0                  (defaults: ~/.asc/signing's App Store profile,
#                                                   "Apple Distribution", upload on)
#   SERVICE_PROFILE=… WIDGETS_PROFILE=…            (the extensions' profiles, for
#   BROADCAST_PROFILE=…                            `<bundle>.NotificationService`, `<bundle>.Widgets` and
#                                                   `<bundle>.Broadcast`; an extension without one is left
#                                                   out of the build)
#   DEMO=1 BUILD=… bash scripts/release.sh         (a demo: the offline fixture in-process, no server
#                                                   or account; `script/demo.ts`)
set -euo pipefail
cd "$(dirname "$0")/.."

BUILD="${BUILD:?BUILD is the build number, above the latest on TestFlight}"
VERSION="${VERSION:-0.1.0}"
BUNDLE_ID="${BUNDLE_ID:-hazel.app}"
PROFILE="${PROFILE:-$HOME/.asc/signing/hazel_appstore.mobileprovision}"
SERVICE_PROFILE="${SERVICE_PROFILE:-$HOME/.asc/signing/hazel_notification_service_appstore.mobileprovision}"
WIDGETS_PROFILE="${WIDGETS_PROFILE:-$HOME/.asc/signing/hazel_widgets_appstore.mobileprovision}"
BROADCAST_PROFILE="${BROADCAST_PROFILE:-$HOME/.asc/signing/hazel_broadcast_appstore.mobileprovision}"
APP_GROUP="group.$BUNDLE_ID"
IDENTITY="${IDENTITY:-Apple Distribution}"
OUT=build/release

# A demo bundles the offline fixture in-process (`script/demo.ts`); a release talks to its install.
if [ "${DEMO:-0}" = "1" ]; then SCRIPT=build:hazel:demo; else SCRIPT=build:hazel; fi
python3 scripts/fonts.py >/dev/null
# The app's script and the web's icons (`build-hazel.sh`).
bun run "$SCRIPT" >/dev/null
bun scripts/export-icons.ts build/icons/Icons.xcassets >/dev/null
xcodegen generate --quiet
rm -rf "$OUT" && mkdir -p "$OUT"
# What a profile grants: `granted <profile> <entitlement key>` prints its value, or nothing.
granted() { security cms -D -i "$1" | plutil -extract "Entitlements.$2" raw -o - - 2>/dev/null || true; }
COMMUNICATION=NO
if [ -f "$SERVICE_PROFILE" ] && [ -n "$(granted "$SERVICE_PROFILE" 'com\.apple\.developer\.usernotifications\.communication')" ]; then
	COMMUNICATION=YES
fi
xcodebuild -project Hazel.xcodeproj -scheme Hazel -configuration Release \
	-destination 'generic/platform=iOS' -derivedDataPath build/derived-release \
	HAZEL_BUNDLE_ID="$BUNDLE_ID" HAZEL_COMMUNICATION_NOTIFICATIONS="$COMMUNICATION" \
	MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$BUILD" \
	CODE_SIGNING_ALLOWED=NO -quiet build
APP="$OUT/Payload/Hazel.app"
mkdir -p "$OUT/Payload"
cp -R build/derived-release/Build/Products/Release-iphoneos/Hazel.app "$APP"

# Signed with what the profile grants: its team's identifier for this app.
cp "$PROFILE" "$APP/embedded.mobileprovision"
security cms -D -i "$PROFILE" > "$OUT/profile.plist"
TEAM=$(plutil -extract TeamIdentifier.0 raw -o - "$OUT/profile.plist")
GRANTED=$(plutil -extract Entitlements.application-identifier raw -o - "$OUT/profile.plist")
[ "$GRANTED" = "$TEAM.$BUNDLE_ID" ] || { echo "profile is for $GRANTED, not $TEAM.$BUNDLE_ID" >&2; exit 1; }
# Push (APNs): granted when the App ID has the Push Notifications capability; without it the app
# ships without push, as before (`PushNotifications.swift` then gets no token).
APS=$(plutil -extract Entitlements.aps-environment raw -o - "$OUT/profile.plist" 2>/dev/null || true)
[ -n "$APS" ] || echo "warning: the profile grants no aps-environment: push is off in this build" >&2
# The App Group (the widget's inbox, `Shared/WidgetInbox.swift`), when the profile grants exactly it.
groupOf() {
	local groups
	groups=$(security cms -D -i "$1" | plutil -extract 'Entitlements.com\.apple\.security\.application-groups' xml1 -o - - 2>/dev/null || true)
	case "$groups" in *"<string>$APP_GROUP</string>"*) echo "$APP_GROUP" ;; esac
}
GROUP=$(groupOf "$PROFILE")
# Communication Notifications, on the app as on its service, when the profile grants it.
APP_COMMUNICATION=""
[ -n "$(granted "$PROFILE" 'com\.apple\.developer\.usernotifications\.communication')" ] && APP_COMMUNICATION=1
[ -n "$GROUP" ] || echo "warning: the profile grants no $APP_GROUP: the widget shows nothing in this build" >&2
# `entitlements <file> <bundle id> <aps> <group> <communication>`
entitlements() {
	cat > "$1" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
	<key>application-identifier</key><string>$TEAM.$2</string>
	<key>com.apple.developer.team-identifier</key><string>$TEAM</string>
	<key>get-task-allow</key><false/>
	<key>beta-reports-active</key><true/>
${3:+<key>aps-environment</key><string>$3</string>}
${4:+<key>com.apple.security.application-groups</key><array><string>$4</string></array>}
${5:+<key>com.apple.developer.usernotifications.communication</key><true/>}
</dict></plist>
PLIST
}
entitlements "$OUT/entitlements.plist" "$BUNDLE_ID" "$APS" "$GROUP" "$APP_COMMUNICATION"
# Embedded frameworks first (LiveKit's WebRTC, for voice calls), each with no entitlements of its own.
for framework in "$APP"/Frameworks/*.framework; do
	if [ -e "$framework" ]; then codesign --sign "$IDENTITY" --force "$framework"; fi
done
# The extensions, each with its own profile; one without a profile (or for another bundle ID) is left
# out, and the app ships without it.
for pair in "NotificationService:$SERVICE_PROFILE" "Widgets:$WIDGETS_PROFILE" "Broadcast:$BROADCAST_PROFILE"; do
	name="${pair%%:*}" profile="${pair#*:}" appex="$APP/PlugIns/${pair%%:*}.appex"
	id="$BUNDLE_ID.$name"
	[ -d "$appex" ] || continue
	if [ ! -f "$profile" ] || [ "$(granted "$profile" application-identifier)" != "$TEAM.$id" ]; then
		echo "warning: no profile for $id: $name is left out of this build" >&2
		rm -rf "$appex"
		continue
	fi
	cp "$profile" "$appex/embedded.mobileprovision"
	group=$(groupOf "$profile")
	[ -n "$group" ] || echo "warning: $id's profile grants no $APP_GROUP: it cannot reach the app's container" >&2
	communication=""
	[ "$name" = NotificationService ] && [ "$COMMUNICATION" = YES ] && communication=1
	entitlements "$OUT/$name.entitlements.plist" "$id" "" "$group" "$communication"
	codesign --sign "$IDENTITY" --entitlements "$OUT/$name.entitlements.plist" --generate-entitlement-der --force "$appex"
done
codesign --sign "$IDENTITY" --entitlements "$OUT/entitlements.plist" --generate-entitlement-der --force "$APP"
codesign --verify --strict --verbose=2 "$APP"

(cd "$OUT" && zip -qry Hazel.ipa Payload)
echo "$OUT/Hazel.ipa  $BUNDLE_ID $VERSION ($BUILD)"
if [ "${UPLOAD:-1}" = "1" ]; then
	asc builds upload --app "$BUNDLE_ID" --ipa "$OUT/Hazel.ipa" --wait
fi
