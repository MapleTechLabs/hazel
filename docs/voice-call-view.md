# The call in full

A call can be seen in full: every person as a tile, cameras and shared screens included. This is
the design of that view (`apps/shared-screens/src/voice/VoiceStage.ts`), which replaced the call's dialog.

## Where it lives

**A surface over the page, beside the sidebar. Not a route, and not a dialog.**

- The sidebar stays. The view covers the main column only, so the channels, the unread marks and
  the call's own panel are still there, and pressing a channel goes to it (and minimises the view).
  On a phone there is no room beside it: the view is the whole screen.
- A call is not a place in the app. It outlives every route (`VoiceCall` wraps the shell), a reload
  cannot bring it back, and a URL for it would name nothing a second person could open. As a
  surface, the page under it keeps its scroll position and its draft, and "back to chat" is exactly
  that: the page you left.
- A dialog was the wrong size and the wrong kind: it dimmed and trapped the page for something a
  person keeps open for an hour, and its width was too small for a shared screen.

## Getting in and out

| In                                                                                                     | Out (the call goes on, in the sidebar's panel)                |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| The sidebar's row for the call you are in (`ShowVoiceCall`)                                            | The header's minimise button                                  |
| The panel's and a phone bar's "Open call"                                                              | The panel's same button, now "Back to chat"                   |
| The channel header's "In call" (joining the same call again)                                           | Escape, when nothing else takes it                            |
| The call card's "Open" (see below)                                                                     | Going anywhere: a channel in the sidebar, a link, the palette |
|                                                                                                        | Any link pressed outside the view, even the page under it     |
|
| The sidebar's row for a call you are not in is unchanged: it opens that channel, and "Join" enters     |
| the call. What is pinned and the layout asked for are kept while the view is minimised, for that call. |

## What is in it

```text
┌ signal  general                                      [layout] [minimise] ┐  header
│         ● Good · 4 people · 23 ms round trip …                           │
├──────────────────────────────────────────────────────────────────────────┤
│                                                                          │
│                               the tiles                                  │  all the room
│                                                                          │  the bars leave
├──────────────────────────────────────────────────────────────────────────┤
│                    (spotlight) everyone else, small                      │  strip
├──────────────────────────────────────────────────────────────────────────┤
│             mic  deafen  camera  share  settings  leave                  │  controls
└──────────────────────────────────────────────────────────────────────────┘
```

One calm ground (the page's), one raised surface (the tiles), no borders. The only colour is the
speaking ring, the connection's word, and leaving.

### A tile

- **No camera:** the person's avatar, centred, on the tile's quiet surface.
- **Camera on:** the picture fills the tile, cropped to it (`cover`). Your own is mirrored; nobody
  else sees it mirrored.
- **A shared screen** is a tile of its own, named "Grace's screen", beside Grace's own tile: she
  keeps her camera and her speaking ring. A screen is never cropped (`contain`) and never mirrored.
- **Over any of them:** a chip in the bottom corner with the name and a word for their state
  (Speaking, Listening, Muted, Deafened, Muted for you; your push-to-talk key). Marks in the other
  bottom corner only for what is off (mic, sound, silenced here). The chip and marks sit on the
  overlay surface, so they read over any picture in both themes.
- **Speaking:** a ring inside the tile's edge, at once, leaving after a short hold (as an avatar's),
  with no fade under Reduce Motion.
- **Actions** in the top corner on hover or focus, always on touch: pin, and for another person how
  loud they play here.
- **A right click** on any tile opens its menu. Another person's opens on their name and state, then
  a volume slider (0 to 200%, in steps of 5; the arrow keys move it, and the menu stays open while
  it moves), "Mute for me" (checked while they are silenced here; the slider keeps the volume for
  when they are not), "Reset volume" (off at 100%: it is always there, so the open menu keeps its shape while
  the slider moves), and Pin or Unpin. Your own tile and a
  screen offer only Pin or Unpin. The slider is a kit menu entry (`MenuEntry.range`); iOS's system
  menu has none, and shows it as its label and value.

### The two layouts

|               | When                                    | What                                                                              |
| ------------- | --------------------------------------- | --------------------------------------------------------------------------------- |
| **Gallery**   | Nothing shared, nothing pinned          | Every tile at one size, as large as the room holds them all, the last row centred |
| **Spotlight** | A screen is shared, or a tile is pinned | That tile has the stage; everyone else is a strip of small tiles under it         |

- A shared screen takes the stage by itself: it is what the call is about. With two shared, the first
  is large and the other waits in the strip.
- **Pin** any tile to make it the large one (a pin wins over a share); **unpin** to let the view
  decide again. A strip tile is one button: pressed, it is the pinned one.
- The header's button asks for the other layout by name. A gallery asked for shows a share as one
  tile among the others. That choice lasts while the same screens are shared: someone starting or
  stopping a share is news, and the view decides again.
- A camera alone never makes anyone large, and nobody is made large for talking: a view that jumps
  with every voice is not calm.

### How many people

Sized by the renderer (`callStage`), never by the view. The gallery tries every column count and
keeps the one with the largest tiles; a tile is 16:9, and taller where the room has the height (up
to 4:3 in a wide room, 4:5 in an upright one). In a wide room a layout within a tenth of the best
with fewer rows wins, so two people sit side by side.

| People  | Wide (main column of a 1180 by 720 window)                     | Phone (390 by 760) |
| ------- | -------------------------------------------------------------- | ------------------ |
| 1       | One tile, and a line on how the others get in                  | The same           |
| 2       | Side by side                                                   | One over the other |
| 3 to 4  | Two rows of two (three: two and one centred)                   | A column           |
| 5 to 9  | Three columns, the last row centred                            | Two columns        |
| A crowd | Tiles stop shrinking at 144 wide and scroll; the bars stay put | The same           |

A spotlight's strip is one row at a fixed tile size (160 wide; 128 on a phone) that scrolls sideways.

### The controls

Mic, deafen, camera, share screen, call settings, leave: one centred row, 44pt on a phone.

- Mic and deafen are as in the panel: pressed means off, drawn as a loss.
- Camera and share are the other way round: pressed means on, because off is how a call starts and
  is no loss. They show what the call's people carry, not what was pressed: a camera the browser
  refused never looks on, and the next press asks again.
- Share screen is not drawn where the browser cannot capture one (a phone).
- A share carries its sound where the browser offers it (Chromium: a tab's, a ticked box in its
  picker). It is one more audio track of the sharer's, so it plays at the volume you gave that
  person, and not at all while you are deafened.
- A camera that will not start says why (blocked, none found, in use).
- Closing the browser's screen picker says nothing: that was an answer. A browser rejects that and
  a block the same way, so only what else it says tells them apart (`screenFailureOf`): Chromium
  names the system when macOS's Screen Recording permission refused it, and that says "Screen
  sharing is blocked" and where to allow it. How fast the refusal came is not read: a person can
  close a picker at once, and "blocked" said of a cancel is worse than silence about a block. So a
  browser that reports a system block in a cancel's own words (Firefox and Safari do) is silent.
- A camera or a screen is captured by the call and then published (`livekit/capture.ts`), so one the
  browser hands over after the call was left (a prompt answered late) is stopped at once, not left
  on until the SDK gives up publishing it.
- The camera and a share wait on the browser (a prompt, a picker left open) in lanes of their own
  (`livekit/control-lanes.ts`): a mute or a push-to-talk key let go never waits behind them.
- The call's settings (the gear) list the cameras under the speaker. A camera that is on moves to
  the one picked; one that is off opens on it. The pick is asked of the browser exactly: asked as
  a preference, Chromium keeps the camera it has. One that is gone is the system's.

## The call in its channel

A call is also a message in its channel: its **card**, posted when the first person joins
(authored by them) and kept until the last one leaves. Its thread is the call's chat.

- **Record** (`voice_calls`, the channel's `ChannelObject`, synced to its viewers with the message's
  page): keyed by the card's message id; when it started and ended, who is in it now, and everyone
  who was. Written on a join or a leave (`worker/objects/channel/voice.ts` `syncCall`), never on a
  heartbeat. The card notifies nobody, reaches no bot and is not mirrored to a synced Slack or
  Discord channel: it is the channel's record of the call, not something someone said.
- **Card** (`MessageRow.call`, drawn by `hz:message` in place of the text): while live, a green
  phone mark, "Call in progress", the time it has run (counted each second by the renderer, so the
  row's data does not change with the clock), who is in it as names and faces, and **Join** (or
  **Open** for the call you are in). Once over: "Call ended", how long it lasted, everyone who was
  in it, no button. A host that cannot call offers no button. Its row has no edit or copy.
- **Chat**: the card's thread, named **Call chat**. The view's header has a **Chat** button (a
  toggle): the chat opens in a panel beside the tiles, the call still in view (on a phone, a sheet
  over it), and pressed again it closes. The panel is the channel's thread panel, resizable (360
  wide until dragged), with no "Generate thread name" or rename: its title is "Call chat" (one made
  before the name existed still reads so), and its composer says "Message the call...". Beside the
  call (`ThreadPanel`'s `inCall`) it is quieter than the card's thread in the channel: the list
  starts at the first message, without the call's card and its reply count (the call is on screen,
  and the card's "Open" would open the view it is in); an empty one says "No messages yet" and what
  the chat is for; and its bar only closes it (following the thread and its full view stay on the
  card's thread). The view's header is a bar of the app's height with its hairline on a wide
  screen, so one line runs across the call and its chat. The thread is created the first
  time anyone asks, from the call view or the card's own thread (its id is derived from the card,
  so two people asking at once open the same one). The client names it (`channel.createThread`'s
  `name`), and automatic naming only renames a thread still called "Thread", so it keeps its name.
  The panel stays open while the view is minimised, for that call. A call in a thread has no
  thread of its own (threads do not nest): Chat opens that thread instead, and the view steps aside.
- **iOS** draws no card yet: the row shows its text ("Call in progress", "Call ended · 23 min").

## How it is built

- **Kit** (`packages/ui`): `callStage` (the view's four rows and how the tiles are sized) and
  `callTile` (one tile's layers), with recipes, fixtures, Swift stubs and six icons.
- **State** (`protocol.ts`): a person carries `cameraTrack` and `screenTrack`, ids of pictures kept
  in the page (`media.ts`). `stage-layout.ts` turns the people and the user's choices into tiles, as
  plain data.
- **Screens** (`apps/shared-screens/src/voice`): the call (`VoiceCall.ts`; its state, Commands and
  toasts in `call-state.ts`, `call-commands.ts`, `call-toasts.ts`), the view (`VoiceStage.ts`, made
  by `makeVoiceStage` beside the host's chat panel), the sidebar's panel and a phone's bar
  (`VoicePanel.ts`), the audio settings (`VoiceDevicePicker.ts`) and a DM's ring (`IncomingCall.ts`).
- **Host** (`CallHost`, `shared-screens/src/voice/host.ts`): what the screens need of the app around
  them: the join requests, the push-to-talk key and its recorder, the window's focus, Escape and links
  outside the view, the kept settings, the sounds, the ring. The web's is `apps/web/src/voice/host.ts`
  (and its frame rules, `stage.ts`); a host without one of them gives nothing.
- **Media** (`CallMedia`, `shared-screens/src/voice/media.ts`): the call's contract on every host:
  `session` (join on run, leave on interrupt) is a `Stream` of `VoiceEvent`s, `control` steers it,
  and joins fail with `CallJoinError`.
- **Engine** (the web's `CallMedia`, `voice/livekit/`, LiveKit JS): a scoped room (`room.ts`), the
  mic's gate and filter (`mic.ts`), on `Effect.tryPromise`; publishes the camera and a screen, keeps every video track,
  local and remote, under an id while it lasts.
- **The picture** (`CallVideo`, `shared-screens/src/voice/video.ts`; the web's `video-extension.ts`): an extension in a tile's `media` slot. LiveKit
  attaches the element itself, so it sends a picture only to tiles that show one, at their size.
  On iOS it is LiveKit Swift's `VideoView` (`apps/ios/Hazel/Voice/CallVideo.swift`), drawing the track
  `VideoTracks` keeps under the id (`VoiceSession` keeps the set on every snapshot); `cover` is its
  `fill`, `contain` its `fit`. A tile's `media` slot drops an extension's placeholder inset on both
  (`margin: 0` on the web, `hzScreenFills` in `HzCallTile`).
- **Token** (`apps/backend/src/services/livekit.ts`): may publish `camera`, `screen_share` and
  `screen_share_audio` as well as the mic.
- **In the real shell** (`apps/web/src/test/real-shell.ts`): browser tests mount the app's own
  root over the offline fixture with a scripted call, so the sidebar row, where the shell puts
  the view, and its routes are tested as they run.

## Not in this version

- No picture-in-picture while minimised: the panel shows the call, not the pictures.
- Nothing says a share has sound, and a sharer cannot turn it off without sharing again.
- The camera pick is not kept for the next page, as the mic's and the speaker's are not.
- A picture in the call's chat does not open the viewer over the call.
- A call does not notify anyone that it started, not even in a DM.
- iOS runs the same call screens (`phone/call.ts`, `docs/ios-native.md`), with no meter in its
  settings, no Krisp or Hazel filter (the system's voice processing), and no push-to-talk key. Its
  camera is the front or the back one (the settings' camera list); it shows everyone's cameras and
  shared screens, and shares its own screen through a Broadcast Upload extension (the whole screen,
  from the system's picker; on a device only).
- The iOS screen share is not in releases yet: App Store Connect needs the `hazel.app.Broadcast`
  identifier with the `group.hazel.app` App Group, and its App Store profile saved as
  `~/.asc/signing/hazel_broadcast_appstore.mobileprovision`; `release.sh` leaves the extension out
  until then. ReplayKit's broadcast API is deprecated from iOS 27 (ScreenCaptureKit's
  `SCContentSharingPicker` replaces it); while the app supports iOS 26 the extension stays, and a
  ScreenCaptureKit path for 27 is a follow-up.
