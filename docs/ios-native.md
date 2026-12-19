# iOS fully native

Status: shipped; this records the plan (2026-11-27, decided with the user) and what changed after it. 2026-11-28: the hybrid app (`HazelHybrid`, its
capture code and its half of the page bridge) is deleted; 2026-11-29: the web fallback is deleted,
every route is native from the one registry; `Hazel` ships to TestFlight (3186.6 on). Builds on `docs/hazel-ui.md` (goal 2: iOS
screens fully native) and `docs/hazel-ui-phase4.md`.

## Why

TestFlight 3186.5 (`e4949db`) felt like a web page: sideways panning, selectable chrome text, desktop
menus on long press, no swipe back. The shipping app (`HazelHybrid`) is the web app in a `WKWebView`
whose native parts keyed off DOM annotations that only the old web pages wrote: `data-ui`
(`ui/semantic.ts`, 10 files before, 1 now), `nativeContextMenu` (`page/chat/row-context.ts`), the
message list's `data-list-count` and `data-list-key` (`mount/message-list.ts`, deleted) and
`mobileBackLink`. Phase 4 replaced those pages with `hazel` ones, `readScreen()` returns null, the
shell never pushes (`ShellView.swift` `follow`), and everything is the web view at the root.

## Decisions (user, 2026-11-27)

1. **Full native now**, from the one shared codebase and the one design: shared `hazel` screens drawn
   by HazelUI's SwiftUI renderers, the script in JavaScriptCore. No more DOM capture.
2. **A new app target, `Hazel`**, built on HazelUI from the start. It reuses the hybrid's sign-in
   (`HostBridge.swift`), push (`PushNotifications.swift`) and keychain record, ships as `hazel.app`,
   and keeps a web view only as the fallback for a route with no native screen (deleted 2026-11-29:
   every route is native; the keychain record is HazelUI's `NativeVault`). `HazelHybrid` and its
   capture code (`web/list-capture.ts`, `semantic-tree.ts`, `look.ts`, `NativeList`, `NativeScreen`,
   `FramePool`) are deleted once `Hazel` covers the phone's flows.
3. **No stopgap** for the hybrid: TestFlight is not in use yet.
4. **The route table moves to shared code**, on Effect UI's `Route` (`apps/shared-screens/src/app/route.ts`);
   the web imports it from there.
5. **Everything native:** system navigation, menus, sheets, alerts, pickers and keyboard. Message
   text is selected the iOS way, through "Select Text" in the long-press menu; nothing else selects.

## What native means (the checklist each phase is held to)

- Navigation: `NavigationStack` push and pop, interactive swipe back (cancellable), system tab bar.
- Menus: long-press context menus, pull-down menus and pickers are `UIMenu`; confirms are alerts or
  confirmation dialogs; forms are sheets with detents.
- Scrolling: one axis, system momentum and rubber-banding, no JavaScript on the scroll path.
- No text selection outside "Select Text".
- Touch targets of 44pt or more; haptics from the renderers (selection, impact, success).
- Keyboard: the composer rides it, interactive dismiss, hardware keyboard Return sends.
- Safe areas, Dynamic Type where the recipes allow it, dark mode from the tokens.

## Running it

`bash apps/ios/scripts/build-hazel.sh` builds `Hazel.app`. Against the local fixture (`bun apps/ios/scripts/fixture-backend.ts`),
launch with `-HazelApiUrl http://127.0.0.1:4320 -HazelToken fixture`; without them it signs in to
Hazel's install through the system sheet. The script is `apps/ios/script/entry.ts`.

### How the app is put together (one codebase, a host per platform)

- **Screens** are shared `hazel` components (`apps/shared-screens`). One registry for every host,
  `app/screens.ts`, says which page each route draws and its props (from the `Session`, the
  install, the clock, the theme and sounds), and on the phone its tab and title; the tabs are one
  table there (`TABS`). Every route has an entry, so a new route does not compile until it says
  what it draws everywhere. Each host only says how it loads a page (`app/pages.ts`'s `PageTable`):
  the phone's `phone/pages.ts` (all in the bundle), the web's `web/src/root/native-pages.ts`
  (lazy chunks with browser Layers). A page the web frames in its shell is `framed` (the phone puts
  it in a titled screen). There is no web fallback: the only web view is a bot's HTML page
  (`HtmlRender`).
- **Wiring** belongs to each feature (`channel-sidebar/hosted.ts`, `chat/hosted.ts`,
  `dms/hosted.ts`, `activity/hosted.ts`, `notifications/hosted.ts`, `org/hosted.ts`): screens get
  `Navigator` (`app/navigator.ts`: open, replace, back), the data, and only what truly differs per
  platform as a named host service (`SidebarHost`, `DmsHost`, `MessageListHost`). The web uses the
  same modules for the sidebar, DMs and the inbox. App requests are exhaustive (`appRequestsOn`).
- **Who and where** is one live `Session` (`app/current-session.ts`, `makeCurrentSession`):
  switching organization or refreshing the user redraws the shell, with no restart. The sign-in and
  onboarding gate is shared too (`app/gate.ts`): signed out, the phone's shell stands on the sign-in
  route; signed in to no workspace, on onboarding or the workspace list, as `/` sends the web. The install (`Install`) is in `app/screens.ts`.
- **The phone** is `phone/PhoneShell` (the system tab bar over a `ts:navigation` per tab, every tab's
  screens kept alive, native toasts) and its navigation queue (`phone/navigation.ts`). The script
  (`apps/ios/script/`) boots and mounts the one shell, signed in or not (`entry.ts`); `phone-host.ts` holds the
  phone's own decisions. What the phone does not do yet shows a "not on iPhone yet" toast.
- **Presentation** stays on the control. Shared switches and sheets request
  `.annotate(Tessera.Presentation, "adaptive")`. The bridge in `apps/ios/script/entry.ts` declares
  system support for navigation, screens, app tabs, switches and sheets. HazelUI reads the resolved
  mode in `Presentation.swift`. The phone adds Apple title and sheet hints at composition time.
  In-page tabs request the custom strip, and an unannotated control keeps its previous rendering.
  The web host consumes the hints without adding DOM attributes. Keep checked state, navigation
  history and dismiss handlers in the shared model.
- **Layout is vocabulary**: `screen.fill` and `navigation.pushedTabBar`. An `item` or `link` with an
  `href` and no press handler opens it, and the app routes it.
- **Theme**: `script/theme.ts` `themeStore` holds the user's `ThemePreference`. What a customization
  does to the tokens is derived once, in `packages/ui/src/theme.ts` (the web's CSS variables
  come from the same tables); the script resolves it to sRGB and hands it to the shell
  (`__native.shell.theme`, `Hazel/ThemeSettings.swift`), which keeps it in UserDefaults, installs it
  in `TesseraTheme.Runtime` (token colours and radii read it, live) and sets the display mode on every
  window. Before any is kept, the app draws the default theme (`TesseraTheme.defaultPalette`, generated).

### Voice calls

- **One call, shared**: the call is the web's (`shared-screens/src/voice`: `VoiceCall` wraps the
  phone shell, `VoicePanel` is the bar over the tab bar, `VoiceStage` the full view in a sheet,
  `IncomingCall` a DM's ring where the system does not ring; `phone/call.ts` only places them). The
  phone provides the call's two services in `script/voice.ts`: `CallMedia` on the shell's session
  and `CallHost` (the system's call screen, cues, what is kept in UserDefaults, `VoicePresence`).
- **Media**: LiveKit's Swift SDK in the shell (`apps/ios/Hazel/Voice/`). `VoiceSession` joins with
  `voice.join`'s credentials, publishes the mic, plays the others (each at its volume here), mutes and
  deafens (deafened is told to the others on `hazel.voice.state`, as the web does), and reports each
  change as a JSON snapshot, which `CallMedia.session` turns into the call's `VoiceEvent`s.
- **Video**: the camera is the front or the back one (`setCamera`, `setCameraPosition`; the
  settings list both as the call's cameras) and asks for the camera the first time
  (`NSCameraUsageDescription`). A camera that will not start (denied, none on the device, as on the
  simulator, or failing) stays off and rides on the next snapshot as `failure`, which is the call's
  `MediaFailed`. Each person's camera and shared screen are carried by track sid
  (`cameraTrack`, `screenTrack`), the tracks kept in `VideoTracks`, and the shared `CallVideo`
  extension draws them with LiveKit's `VideoView` (`Hazel/Voice/CallVideo.swift`).
- **Screen share**: the Broadcast Upload extension (`apps/ios/Broadcast/`, ReplayKit, LiveKit's
  `LKSampleHandler`) captures the whole screen and hands it to the app over a socket in the App
  Group container (`RTCAppGroupIdentifier`, `RTCScreenSharingExtension` in both Info.plists). Share
  screen (`setScreenShare`) shows the system's broadcast picker; LiveKit publishes the share once the
  broadcast starts, and stopping (or the system's red pill) ends it. The button shows only where
  `canShareScreen`: the app carries `Broadcast.appex` and LiveKit can reach that socket. Not on the
  simulator, which runs no broadcast and whose container path is longer than a Unix socket's. A
  release leaves the extension out until it has its own profile (`release.sh`, `BROADCAST_PROFILE`).
- **Audio session**: `CallAudio` alone configures it (`.playAndRecord`, `.voiceChat`, Bluetooth HFP),
  with LiveKit's automatic handling off and its engine allowed to run only while the session is
  active. CallKit activates it (`provider(_:didActivate:)`); where CallKit refuses a call,
  `CallAudio.takeOver()` activates it in the app. Outputs: speaker, receiver, wired and Bluetooth headsets. `NotificationSounds`
  leaves the session alone during a call. The `audio` background mode keeps a call going locked.
- **The call's life**: the shared `VoiceCall`: `JoinVoice` asks `voice.join`, the announcer beats
  `voice.heartbeat` while connected and sends `voice.leave` (its `clientId` kept in UserDefaults, so
  a relaunch takes back what a crash left listed).
- **CallKit** (`CallCenter`): every call is the system's too: the lock screen, the Dynamic Island,
  Recents (a tap there joins again through `__hazel.joinCall`), AirPods and CarPlay. Starting and
  leaving are `CXStartCallAction` / `CXEndCallAction`; a dropped call is reported ended. The system's
  hang-up asks the call to leave (`__hazel.leaveCall`, the host's `LeaveVoice`) and its mute button
  asks it to mute (`SetVoiceMuted`), which it decides as for its own button. A call the app ends
  (left, or a join that failed) ends the system's too (`CallHost.reportPresence(null)`). No CallKit
  in China mainland (App Store rule): the call stays in the app there. Nor on the simulator
  (`CallCenter.isAvailable`): its CallKit takes an outgoing call and resets moments later, which
  would hang it up, so the simulator exercises the in-app fallback.
- **Ringing** (`VoipPushes`, PushKit): a DM call rings the phone with the system's incoming call
  screen, the app running or not. The VoIP token rides on the phone's push registration
  (`pushDevice.register`'s `voipToken`); the API sends a VoIP push (`kind: call`) to a phone that has
  one and a regular push otherwise, and a second (`kind: callEnded`, `ended` or `answered`) to stop
  the ring. Every VoIP push reports a call to CallKit at once, as iOS requires (one with nothing to
  ring is reported and ended). Answering joins through the script (`CallCenter.onAnswer`,
  `__hazel.joinCall`), whose `connect` takes the answered call over. Where the system does not ring
  (the simulator, China mainland: `ShellVoice.systemRings`), the shared `IncomingCall` card rings
  over the screens, silently. The simulator has no working
  CallKit: `hazelchat://debug-voip?kind=answer&channelId=…&title=…` (debug builds) runs what
  answering does next; the ring itself needs a device.
- **UI**: the conversation's bar has a phone button (`ChannelScreen`); the shell draws the call's bar
  (`VoicePanel`) in the tab bar's `accessory` slot and its full view (`VoiceStage`) in a `fill` sheet
  (`phone/call.ts`). The call's chat beside it is the phone's conversation screen on the card's thread.
- **Testing**: `bun apps/ios/scripts/fixture-backend.ts <port> --voice` mints real LiveKit tokens. The
  simulator's WebRTC binds to Wi-Fi directly, so a VPN that routes everything (Cloudflare WARP)
  blocks its media; pause it for a live check.

## Phases

Every phase is a PR in a stack against `main`. Verify on the simulator through T3's device tools
(screenshots, recordings for gestures), record snapshot tests for each renderer touched, and keep
`bun run --cwd packages/ui test:web` green when a shared recipe moves.

| Phase | Work                                                                                                                                                                 | Proof                                                                                |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| N0    | `Hazel` target: HazelUI, the JavaScriptCore runtime, sign-in and the keychain session from the hybrid, a web fallback view                                           | Sign-in reaches the native root; a fallback route shows                              |
| N1    | Route table in shared code; the native root: `ts:tabBar`, one `ts:navigation` per tab, route and stack in sync, deep links                                           | Recordings: tabs, push, swipe back, a cancelled swipe, a deep link                   |
| N2    | Chat: channel list, DMs, Activity as tab roots; the conversation and thread as shared screens (lanes PC8, PC9); native message and row menus; emoji picker; composer | Screenshots against the web; 120 Hz scroll logs; typing, sending, reactions, threads |
| N3    | Notifications, profile, More, the phone's settings pages; the stubs they need (choiceGroup, slider, banner, property, disclosure, ...); customers in the fallback    | Snapshot tests per renderer; screenshots per flow                                    |
| N4    | Push opening its screen, photo picker and uploads, share, lightbox                                                                                                   | A device run with G4 and G7 numbers                                                  |
| N5    | Walkthrough, delete `HazelHybrid`, TestFlight when the user asks                                                                                                     |                                                                                      |
