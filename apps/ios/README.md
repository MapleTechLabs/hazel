# Hazel for iOS

The native app (`Hazel/`): the shared `hazel` screens (`apps/shared-screens`) drawn by HazelUI's
SwiftUI renderers (`HazelUI/`), their script (`script/`, bundled to `build/script/hazel.js`) running in
JavaScriptCore. See `docs/ios-native.md`.

- **Screens** are the shared ones, from the one route registry the web reads too
  (`shared-screens/src/app/screens.ts`), loaded by the phone's page table (`shared-screens/src/phone/pages.ts`)
  in the phone shell (`shared-screens/src/phone/PhoneShell.ts`): system tabs, a navigation stack per
  tab, deep links (`hazelchat:///<org>/chat/<channel>`). Every route is native; the only web view
  is a bot's HTML page under its message (`Hazel/HtmlRender.swift`).
- **Platform services** the screens ask for live in `script/phone-host.ts`: the photo picker and
  uploads (`script/photos.ts`), the theme (`script/theme.ts`), notification sounds (`script/sounds.ts`).
- **Voice calls** run on LiveKit's Swift SDK (`Hazel/Voice/`): `VoiceSession` carries the media,
  `CallAudio` is the one owner of the audio session, `CallCenter` makes each call the system's
  (CallKit: the lock screen, the Dynamic Island, Recents), `VoiceBridge` is
  `__native.shell.voice`. The call and its screens are the web's (`shared-screens/src/voice`, placed
  by `shared-screens/src/phone/call.ts`); `script/voice.ts` is the phone's `CallMedia` and `CallHost`.
- **API shapes** the Swift sends and reads without the script (the push actions' RPCs, the push
  body the notification service reads) are generated from `@hazel/domain` into `Contracts/`
  (`HazelContracts`, `scripts/swift-contracts.ts`): `bun run contracts:generate` after a schema change,
  `bun run test:contracts` decodes the schemas' goldens with them. CI fails when they are stale.
- **Icons** are plain PNGs in HazelUI's resources (`scripts/export-icons.ts`), not an asset catalog.

```sh
bash scripts/build-hazel.sh                  # the simulator app
bun scripts/fixture-backend.ts               # the fixture API (port 4320); launch with
                                             #   -HazelApiUrl http://127.0.0.1:4320 -HazelToken fixture
bun scripts/fixture-backend.ts 4337 --voice  # real calls on LiveKit, with LIVEKIT_URL, _API_KEY and
                                             #   _API_SECRET in the environment (the api's own keys)
bun run test:hazelui --tags item,button      # only these components' snapshots, while working on them
bun run test:hazelui S1                      # HazelUI's snapshot lanes (S0 to S5)
BUILD=<n> bash scripts/release.sh            # TestFlight (HazelChat, `hazel.app`); BUILD above the latest
```
