# Effect-first, one source: the cleanup plan

Status: plan v1 (2026-12-11), from an audit of the server, the client, and web against iOS.

## Where we actually are

**One source, two platforms** is true for the screen bodies and false for the app around them.

What is true:

- All 71 `hazel` tags have a web renderer and a SwiftUI renderer.
- 69 of the tags have conformance fixtures.
- Shared screens contain no raw DOM, and the ui-kit baseline is zero.
- About 88% of `apps/shared-screens` loads on both hosts.

What breaks it:

- **Two shells and two sessions.** Web has `apps/web/src/root` and `apps/web/src/shell` (about 8.4k lines). The phone has `phone/PhoneShell.ts`, `phone/session.ts` and `apps/ios/script/entry.ts`. Each host also has its own page table.
- **Two conversation screens.** Web uses `chat/pages/channel/ChannelPage.ts` with `ThreadPanel` and `IssueControl`. The phone uses `chat/ChannelScreen.ts`. Only `MessageList` and the composer are shared.
- **The phone draws 2 of about 18 modals** (`PhoneModal = ["SetStatus", "Feedback"]`). The rest show a "not on iPhone yet" toast.
- **Nine `notYet` stubs in `apps/ios/script/phone-host.ts`:** search and the palette, starting a DM (twice), deleting a message, creating an issue, retrying a send, jumping to a reply, and keyboard shortcuts.
- **Calls are not shared at all.** On web they live in `apps/web/src/voice` (7.4k lines, outside shared-screens). On iOS they are `phone/call.ts`, `script/voice.ts` and Swift. Video and screen share exist on web only.
- **Swift talks to the API by hand.** `Shared/PushNotifications.swift` builds `message.create` and `pushDevice.register` as NDJSON dictionaries, outside the typed contracts.
- **Web and iOS goldens are never compared with each other**, so drift between the platforms goes unnoticed.

Counting each host's own code, about 65% of UI and logic is shared (`bun run host-lines`).

**Effect-first** is uneven.

- **The server is mostly good.** Services use `Context.Service`, errors are `Schema.TaggedError`, and `catchTag` dominates. The slop sits in a few places:
    - crypto copied five times as raw Promises
    - three hand-rolled WebSocket layers
    - 99 `orDie`, plus 88 one-off `DatabaseError` catches
    - files of 2–2.5k lines in customers, MCP and the bot SDK
    - an imperative bot-SDK gateway loop
- **The client's component layer is good.** Updates go through Commands and Queries, and branching uses Match.
- **What sits under the client's components is not Effect:**
    - `libs/effect-db-collection/src/connection.ts` is 993 lines with zero `Effect.` calls.
    - Platform services are Promise-first, with module `let`s (access token, local cache, the voice engine).
    - There are 90 `catchCause` boundaries, and the reason mappers are copied page to page.
    - Twenty files run over 1,000 lines.
    - 439 files open with the same two suppression lines.

## Rules for every step

1. **Ratchet, don't promise.** Every smell gets a counted CI baseline per package, like `ui-kit-baseline.json`. The baseline may only go down.
2. **Platform differences live in services and primitives, never in pages.** A page never asks which host it is on. A host provides Layers and a frame, nothing else.
3. **No `notYet`.** A request either works on both hosts or is removed from the shared contract.
4. **Edges are named.** `Effect.run*`, `Effect.promise`, `try`/`catch` and `JSON.parse` appear only in files marked as edges: Worker fetch handlers, DO class methods, DOM renderers and the JSC bridge.
5. **Each phase is a stack of small PRs**, each one green and each one leaving the ratchet lower.

## Phase 0: guardrails and deletions (about 1 week)

- **Add `scripts/effect-ratchet`.** It counts, per package:
    - `as any`, `as unknown as`, `as never`
    - `orDie`, `Effect.promise`, `catchCause`
    - bare `JSON.parse`, `localStorage`, module-level `let`
    - `switch` on a `_tag` or literal union
    - `string` ID parameters (`channelId: string`, …)
    - files over 800 lines

    Commit the baseline and fail CI on any increase.

- **Move the `experimentalApiUsage:off` suppression into `tsconfig.base.json`**, then delete the 439 copies of the two header lines.
- **Delete dead code:**
    - `apps/ios/EffectUiSpike` and its `project.yml` target
    - `apps/ios/effect-ui`, after moving `live-globals` into `apps/ios/script`
    - `apps/web/src/parity`, the compare-pages harness that has been dead since #710
- **Remove comment noise:** the 50 comments that cite deleted `web/src/page/...` paths, and the 159 plan tags ("lane F", "PA5", "Phase 3").
- **Fix stale docs:**
    - `docs/ios-native.md` (status, `app/install.ts`)
    - `docs/hazel-ui.md` (four files that no longer exist)
    - the iOS README (the spike)
    - CLAUDE.md ("React Aria patterns"; there is no React)
- **Fix the real bugs found:**
    - `rpc/handlers/channel-webhooks.ts:34` reads `process.env.API_BASE_URL ?? "http://localhost:3010"`. Switch it to `Config.String`.
    - `routes/uploads.http.ts:34` reads `process.env.S3_PUBLIC_URL`. Same fix.
    - `apps/link-preview-worker/src/index.ts` builds the whole HttpApi layer on every request. Build it once.
    - `packages/domain/src/http/api-v1/messages.ts:48,140,156` uses `Message.Schema as any`, which erases the public API's types.

**Done when** the ratchet runs in CI, the dead directories are gone, and the docs match the code.

## Phase 1: one app shell (the headline lie, 3–4 weeks)

1. **Shared session and gate.**
    - Move session, organization selection and the sign-in/onboarding gate into shared code on `CurrentSession`, which only the phone uses today.
    - Make `apps/web/src/root/logic.ts` and `phone/session.ts` thin.
    - Have iOS stop mounting `SignInPage` itself in `entry.ts` and route to it like web does. This removes the `frameOnly` auth routes.
2. **One page table.** `app/screens.ts` stays the single registry. The hosts keep only _how_ a page loads: lazy chunks on web, the bundle on the phone.
    - Remove the `stackOnly` and `frameOnly` forks.
    - Keep `regularOnly` and `compactOnly`; they are adaptive layout, not forks.
3. **One `ChannelPage`.**
    - Merge `ChannelScreen` into `ChannelPage` on `splitView`.
    - The thread and the details are pushed on compact and shown as a side panel on regular.
    - `IssueControl` and the header work on both hosts.
4. **Every modal on the phone.** The phone shell presents any `ModalRequest` as a `sheet` with detents. Delete `PhoneModal`.
5. **Kill the nine `notYet` stubs.**
    - Delete-message, create-issue, retry and jump-to-reply become shared Commands. They should not be per-host handlers.
    - The command palette ships on iOS, since `HzCommandPalette.swift` already exists.
    - DM compose ships as a sheet.
    - Keyboard shortcuts become a hardware-keyboard feature, or leave the shared contract.

**Done when** `phone-host.ts` has no `notYet`, there is one channel page, and `apps/web/src/root` plus `phone/` together are under about 2k lines of host-only code.

## Phase 2: calls in shared code (2–3 weeks)

- **Move the call UI into `apps/shared-screens/src/voice`.** It moves out of `apps/web/src/voice/VoiceCall.ts` and `VoiceStage.ts`, onto `callStage` and `callTile`.
- **Hide media behind one `CallMedia` service:** join, leave, tracks, mute and devices as a `Stream` of call state.
    - Web implements it with LiveKit JS, rewriting `voice/engine.ts` (50 `await`s, `Effect.promise` everywhere) on `Effect.tryPromise` with tagged errors and a scoped Room.
    - iOS implements it with the Swift SDK through the JSC bridge.
- **Decide on video and screen share for iOS** (an open question; see the end).

**Done when** there is one call screen and `phone/call.ts` plus `script/voice.ts` are only the bridge.

## Phase 3: the sync core in Effect (2–3 weeks)

- **Rewrite `libs/effect-db-collection`'s `connection.ts`, `mux.ts`, `history.ts` and `snapshot.ts`** as a scoped `SyncConnection` service:
    - `Socket` for the WebSocket
    - `Schedule` for jittered reconnect
    - `Deferred` for the waiters
    - a `Stream` of Schema-decoded frames
    - a `PubSub` for status and errors, replacing the window `CustomEvent`s in `events.ts`
    - `Effect.log` and spans, replacing `consoleLogger`
- **Stop reading TanStack's private `_state`** (`collection.ts:442`), and remove the `as any` at `:985`.
- **Decode collections to `DateTime` and branded IDs at the edge.** This removes the nine `msOf` copies and the `Date | string` casts.
- **Server side: one workerd socket module in `packages/sync-do`.** It covers typed `WebSocketPair`, safe send and close, and frame decoding. `sync-do/runtime.ts`, `worker/live/runtime.ts` and `bot-gateway/object-live.ts` all use it.

**Done when** sync reconnect is covered by tests with `TestClock`, and there is one socket module.

## Phase 4: client platform services (1–2 weeks)

- **Turn these Promise modules into `Context.Service` per capability:**
    - `core/lib/access-token.ts` (module `let`s), using `SynchronizedRef` or `cachedInvalidateWithTTL`
    - `client-data/platform/web/local-cache.ts` (a hand-rolled deferred)
    - `native-notifications.ts`
    - `session-bearer.ts`
- **Route all 44 direct storage sites through `KeyValueStore.forSchema`** and `Schema.fromJsonString`. This covers `localStorage`/`sessionStorage`, `root/subscriptions.ts:200,250` (settings and keybindings), `auth/return-to.ts` and `voice/settings.ts`.
- **Make the global `bus.ts` listener set an `AppBus` service on `PubSub`.**
- **Collapse the three "dropped files" globals into the `files` event payload.**
- **Replace the seven `let counter = 0` id generators with one `uniqueId`.**
- **Type the frame-to-`hazel` boundary** so that `frame.ts` loses its five `as never`.

## Phase 5: server consolidation (2 weeks, parallel with 1–4)

- **One `Crypto` service in `packages/backend-core`**, with `sha256Hex`, `hmac`, `stableUuid`, `base64url` and `signUrl`, plus a `CryptoError`. It replaces:
    - the five token hashers
    - the three UUID derivations, including the `async` `domain/thread-id.ts`
    - the three base64url copies
    - the two signed-URL derivations
    - the `async` module `oauth-broker/crypto.ts`
- **One error boundary.** Add an RPC middleware or combinator that maps infra errors (`DatabaseError` and similar) to `InternalServerError`. Then:
    - delete the 88 one-off catches and the private `remap` in `rpc/handlers/customers.ts`
    - keep `orDie` only for real invariants, each with a comment saying which
- **Rewrite the bot SDK's gateway loop** (`libs/bot-sdk/src/hazel-bot-sdk.ts:762-1110`) on `Socket`, `Stream`, `Schedule` and `Ref`. Remove the six `run*With` bridges and `Effect.context<any>()`.
- **Clean up types and decoding:**
    - `Schema.fromJsonString` replaces the 28 bare `JSON.parse` calls.
    - Branded IDs replace about 99 `string` ID parameters, starting with `kinds.ts`, `effects/registry.ts` and `org-exports.ts`.
    - `Effect.fn("Module.name")` is used for every named effectful function, starting with `rpc/handlers/customers.ts`: 62 arrow-gens and no spans.

## Phase 6: client error handling and helpers (1 week)

- **One `toFailureMessage` in `shared-screens/lib`**, built with `catchTags` over the RPC error union. It replaces:
    - `reasonOf` ×4, `messageOf` ×3, `commonReason*`
    - the two `failureMessage` copies
- **Move `catchCause` boundaries to `catchTags`** so defects and interrupts propagate.
- **Put shared helpers in `shared-screens/lib/{toast,format,time}.ts`.** These are re-declared today as `close` ×28, `toast` ×14, `plural` ×10, `failed` ×8 and `settled` ×7.

## Phase 7: break up the giants (ongoing, by touch)

- **Client: a folder per page** (`model.ts`, `update.ts`, `commands.ts`, `view.ts`), the way `customers/detail/` already does it. Start with the largest:
    - `SourceDetailPage` (1875 lines)
    - `IntegrationsPage` (1675)
    - `IntegrationPage` (1665)
    - `ListPage` (1570)
    - `MessageList` (1278)
    - `ChannelComposer` (1252)
- **Server:**
    - split `rpc/handlers/customers.ts` (2431 lines) and `customers/ingest-live.ts` (2491) by RPC group
    - split `routes/mcp.ts` (1806) by tool
- **The ratchet's over-800-lines count must fall every month.**

## Phase 8: keep the platforms honest

Three checks in CI, each with a committed baseline that may only improve.

- **Swift uses generated payload types from `@hazel/domain`.**
    - `apps/ios/scripts/swift-contracts.ts` writes `apps/ios/Contracts` (`HazelContracts`) from the schemas, going through JSON Schema on the encoded side. It covers the push actions' RPCs (`pushDevice.register` and `unregister`, `channelMember.clearNotifications`, `message.create`) and the alert push's body (`@hazel/domain/push`).
    - The generator also writes goldens encoded by the schemas. `bun run --cwd apps/ios test:contracts` decodes them with the generated types and encodes them back.
    - `contracts:check` fails when the Swift is stale. After a schema change, run `bun run --cwd apps/ios contracts:generate`.
    - The VoIP push (`Hazel/Voice/VoipPushes.swift`) still reads its body by hand. It moves with phase 2.
- **Web against iOS, per conformance case.**
    - `bun run --cwd packages/ui compare:platforms` runs after `test:web` in the macOS `hazel-ui` job. It pairs each web shot with its HazelUI reference.
    - Each shot loses its margin. The two are laid over each other from the top leading corner, in 4 pt cells, and each cell is matched within one cell. Height that only one side has counts as drift.
    - The check fails on drift over the tolerance that `src/conformance/cross-platform-allowlist.json` does not know, and on a known pair getting worse. `--update` records the current drift; give each entry a note.
    - The first run had 2328 pairs: 183 cases drift, and 612 web shots have no iOS reference yet (the `pending` fixtures).
- **Host-only lines.**
    - `bun run host-lines` counts code lines (no blanks, comments, tests or generated files) as shared, web or phone. Which host loads a file comes from the import graph from each entry (`apps/web/src/entry.ts`, `apps/ios/script/entry.ts`), not from its folder.
    - The counted trees are `apps/shared-screens/src`, `apps/web/src`, `apps/ios/script` and `packages/client-data/src`. The app's Swift outside HazelUI counts as phone.
    - CI fails when the shared share falls below `scripts/host-lines.json`. Raise the baseline with `bun run host-lines:update`, which refuses to lower it.
    - **The first count is 64.9% shared. The target is 90%.** The shell (phase 1) and calls (phase 2) are most of the gap.

## Order

Week 1 is Phase 0. Then Phase 1 runs as the main line, with Phase 5 in parallel because it is server-only and conflict-free. After that come Phases 2, 3 and 4, with 6 and 7 folded into whatever each PR touches.
