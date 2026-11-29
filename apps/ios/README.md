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
- **Icons** are plain PNGs in HazelUI's resources (`scripts/export-icons.ts`), not an asset catalog.

```sh
bash scripts/build-hazel.sh                  # the simulator app
bun scripts/fixture-backend.ts               # the fixture API (port 4320); launch with
                                             #   -HazelApiUrl http://127.0.0.1:4320 -HazelToken fixture
bun run test:hazelui S1                      # HazelUI's snapshot lanes (S0 to S5)
BUILD=<n> bash scripts/release.sh            # TestFlight (HazelChat, `hazel.app`); BUILD above the latest
```

`EffectUiSpike/` is the Effect UI gallery app the renderers were built against (`build-effect-ui.sh`).
