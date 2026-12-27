# Hazel UI: one vocabulary, native renderers

Status: draft v2 (2026-11-26), revised after two independent reviews (technical feasibility against
the Effect UI source, and swarm executability against the Hazel codebase). Builds on
`docs/cross-platform-ui.md` and changes three of its decisions (see "What changes from
cross-platform-ui.md"). Spike: branch `t3/effect-ui-native-spike`, `apps/ios/effect-ui/` and
`apps/ios/EffectUiSpike/`.

## Where to make changes

The shared vocabulary, token definitions, recipes, CSS and Swift theme generators,
TypeScript native host and reusable DOM renderers now live in
[Tessera](https://github.com/MapleTechLabs/tessera). `@hazel/ui` keeps the public
Hazel imports and composes the shared renderers with local components such as chat,
the composer and branded views. Icons, product extensions and SwiftUI views stay in Hazel.

For a shared change, test it in Tessera first. Pin its new commit in
`packages/ui/package.json` and the same commit in `apps/ios/HazelUI/Package.swift` (the wire version
must match), update the Bun lockfile and `Package.resolved`, then run `bun run --cwd packages/ui ui:generate`
and review both the CSS and Swift output. Run `ui:check`, `test` and `test:browser`
in that package. The design notes below describe the original implementation.

## Summary

Shared screens are written once, as Effect UI components in our own element vocabulary (`hazel`):
typed primitives such as `section`, `item`, `list`, `message`, `textField` and `sheet`. Two hosts draw
that vocabulary: on the web it becomes DOM styled with our CSS, on iOS it becomes SwiftUI views, with
no web view. The design language lives in the primitives: a view says what something is and what
state it is in, from small closed sets, and never how it looks. Styles are data: tokens and
per-primitive recipes, which codegen turns into CSS for the web and `Theme.swift` for iOS. Model,
update, Commands, queries and the data layer are shared. Each platform owns its renderers and a few
platform services. A part only one platform draws, such as a shader, is a platform extension:
declared once with typed props, drawn where it is implemented, a placeholder or fallback elsewhere.

## What the spike showed, and what it did not

The channel list ran as an Effect UI component in a bare JavaScriptCore context, on a custom
`Renderer.Host` with no DOM, and SwiftUI drew it in Hazel's look (iPhone 17 Pro simulator):

|                                                         |                                                                   |
| ------------------------------------------------------- | ----------------------------------------------------------------- |
| Script evaluated and mounted                            | 26 ms                                                             |
| First screen                                            | 111 ops                                                           |
| A press, or a new message on a row                      | 1 op, about 110 bytes                                             |
| Swift applying a batch                                  | 0.1 to 0.4 ms                                                     |
| Bundle (minified, with the fixture and `@hazel/domain`) | 242 KB, 82 KB gzipped                                             |
| Globals JavaScriptCore lacked                           | `TextEncoder`, `TextDecoder`, `queueMicrotask`, timers, `console` |

Verified in the Effect UI source (installed commit `4d6d7ec`):

- A third party can define a vocabulary from public exports only. `@effect/ui-opentui` imports just
  `@effect/ui/{Component,Mount,Renderer,View,Command,Subscription}` and builds on `View.ElementBuilder`
  subclasses, `withFields`, `withNoTextContent`, `shorthand` and `Component.define`.
- `textParents` is enforced at runtime, and `h` accepts any tag value, so `h.extension(...)` is possible.
- Rendering is per component: a message re-runs only its component's view; a keyed move is an
  `insertBefore` of an existing node; `update` runs synchronously in `dispatch`; flushes are microtasks;
  `commit` runs once per flush.
- A child component whose vocabulary the host does not list fails as that child (its fallback), not
  silently: its `init` throws and is reported.
- One `effect` 4.1.5 instance serves both the old web framework and Effect UI.

What the spike did not prove, and the gates below must:

- **It sent annotated `Html` attributes, not a typed vocabulary.** A `hazel` vocabulary with JSON props
  has not crossed the bridge (G1).
- **It ran on the simulator, with JS on the main actor, fixture data, and `setProp` ignored.** Device
  performance, especially JavaScriptCore without JIT, is unmeasured (G4, G7).
- **Swift re-read the whole tree per batch.** Per-node observation is unproven (G8).

## Goals

1. One implementation of each shared screen's state, logic and structure, for web and iOS.
2. iOS screens fully native: SwiftUI drawing, system scrolling, menus, sheets and gestures. Scrolling,
   typing and animation never wait on JavaScript.
3. Parity enforced by types and lint: a shared screen cannot use something one platform cannot draw.
4. A consistent design language decided by the primitives, from one source, so screens and platforms
   cannot drift.
5. Incremental: the existing web app keeps shipping while screens move one at a time.

Non-goals for now: Android (the wire is platform-neutral, so a Compose renderer can come later),
macOS (through the same SwiftUI renderer, later), and moving web-only screens (settings, admin) off
the old framework or `Html` (since superseded: see "Phase 4").

## Decisions

1. **Effect UI is the framework for shared screens.** It succeeds the Elm-style framework the web app was
   first built on, and its public `Renderer.Host` is the seam `cross-platform-ui.md` planned to build as
   a `RenderTarget` in a fork of that framework.
2. **Shared screens use the `hazel` vocabulary, not annotated `Html`.** Runtime tags are namespaced
   (`ts:item`, `ts:button`) so a host never confuses them with HTML or SVG names.
3. **Platform-specific parts are extensions, always with a node.** An extension is declared once with
   typed props, events and the platforms that implement it. Every host creates a placeholder node for
   it, so the renderer's bookkeeping holds. The implementing platform draws its registered view there;
   the others draw the extension's fallback child, or an empty placeholder. Web-only `Html` content is
   an extension whose web implementation mounts it, never an `Html` child component in a shared
   screen (that would fail on iOS).
4. **The design language lives in the primitives.** A primitive with no props already looks right.
   Views say what something is and its state, from closed sets of named options, never values. Styles
   are data; codegen writes CSS and Swift. See "Design language".
5. **Primitives are semantic and platform-shaped.** `menu` is a popover on the web and `UIMenu` on iOS.
   A view never asks which platform it is on.
6. **One wire for native hosts:** typed, versioned ops per flush, a command channel for imperative
   requests (focus, scroll, measure) with replies, and events back by node id.
7. **JavaScript runs off the main thread on iOS,** on one JavaScriptCore thread with an Effect
   scheduler that stays in JS. Native owns hot paths: lists virtualize natively, text fields own their
   text while editing (revisioned echoes), swipe-back completes natively.
8. **The data layer becomes a package** that runs on the web and in JavaScriptCore with injected
   platform services, before any shared screen needs live data.
9. **Converted screens ship as islands inside the old web app** until the web app moves to Effect UI,
   over the same data package instances. (Done: the whole app is Effect UI, see "The web shell".)

### What changes from cross-platform-ui.md

- "Annotate the HTML, don't replace it" becomes "shared screens are written in `hazel`". The web is
  protected by pixel diffs against today's kit (G6) and per-screen screenshot diffs instead.
- The planned native-wire package on the old framework's `RenderTarget` becomes Effect UI's
  `Renderer.Host`, no fork.
- Option A vs B (web as style engine, or styles as data) is settled as B. This gives up the old plan's
  trick for the message list (the web lays out rows, native draws bitmaps), so native rich-text rows
  at 120 fps are a gate of their own (G7).

## Architecture

```text
              shared (TypeScript, Effect UI)
  screens (hazel) ─ queries, Commands ─ @hazel/client-data ─ @hazel/domain
                         │
          ┌──────────────┴──────────────┐
   web host (DOM)                 native host (no DOM)
   @hazel/ui/web                  @hazel/ui/native ── ops, commands ──▶ Swift: HazelUI
   generated tokens.css                         ◀── events, replies ──  Tree, primitives,
                                                                        Theme.swift, Runtime
```

### Packages

| Path                                          | Holds                                                                                                                                                                                                                                                                                           |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/ui` (`@hazel/ui`)                   | the vocabulary (`src/vocabulary/`), tokens (`src/style/tokens.ts`) and one recipe file per primitive (`src/style/recipes/<primitive>.ts`), codegen (`scripts/`), the web host (`src/web/`), the native host and wire (`src/native/`), conformance fixtures and the gallery (`src/conformance/`) |
| `packages/client-data` (`@hazel/client-data`) | collections, live queries, the sync client and RPC, moved out of `apps/web/src/core/db` and `src/data`, with every browser API behind a platform service                                                                                                                                        |
| `apps/ios/HazelUI/`                           | Swift package: wire decoding, `Tree`, one view per primitive, generated `Theme.swift`, the JavaScriptCore runtime, platform services, the extension registry                                                                                                                                    |
| `apps/web/src/root/`                          | the web app's Effect UI root: the shell, the frame and the route's pages                                                                                                                                                                                                                        |
| `apps/shared-screens`                         | the screens, with their queries and Commands                                                                                                                                                                                                                                                    |
| `packages/ui/src/custom/`                     | governed `h.custom` composites, capped by `hazel/custom-cap`                                                                                                                                                                                                                                    |

Registries (primitive renderers, extensions, fixtures, recipes) discover their entries by file glob,
so adding one never edits a shared list. Swift has no glob: `ui:generate` writes HazelUI's tag-to-view
switch from `src/vocabulary/spec.ts`, and C0 pre-created one stub view file per tag for its lane.

## The vocabulary

Each tag is a typed builder with chainable props, as `OpenTui`'s are. Text lives only in text
primitives (`textParents`).

| Group       | Tags                                                                                                                                                                                                                                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Layout      | `stack` (axis, density, align), `spacer`, `scroll`, `frame` (surface), `divider`, `callStage` (a call's full view: header, tiles, strip, controls)                                                                                                                                                                                                                       |
| Collections | `list` (keyed rows, sections, anchoring, reach start or end, stick to bottom), `listDivider` (kind: `date`, `unread`)                                                                                                                                                                                                                                                    |
| Content     | `text` (role, tone, strong, numeric, truncate), `heading` (level), `icon`, `iconTile` (tone), `channelIcon` (marks), `image`, `avatar` (presence, size, mark), `avatarStack` (layout), `badge` (tone, size), `progress`, `emptyState`, `peopleStrip`, `callTile` (a call's person or shared screen), `richText` (paragraphs, mentions, links, code, code blocks, quotes) |
| Chat        | `message` (states: `grouped`, `pinned`, `highlighted`, `entering`, `pending`, `failed`; slots: author, time, body, attachments, reactions, thread summary), `reactionBar`, `attachmentGrid`, `embed`, `typingIndicator`                                                                                                                                                  |
| Controls    | `button` (variant, size, iconOnly), `link`, `textField`, `textArea`, `toggle`, `select`, `searchField`, `composer`                                                                                                                                                                                                                                                       |
| Overlays    | `menu`, `contextMenu`, `sheet`, `dialog`, `popover`, `toast`, `tooltip`, `emojiPicker`                                                                                                                                                                                                                                                                                   |
| Structure   | `screen` (title, toolbar, back), `navigation`, `tabBar`, `splitView`, `section`, `item`                                                                                                                                                                                                                                                                                  |

The chat group exists because slot-based `item` cannot express a message row: the web's old row had a hover-only timestamp gutter, group spacing, a pinned border and tint, an
enter animation and focus rings; the sidebar has a thread elbow and avatar stacks. These are primitives with states, not screen code.

Example:

```ts
h.section
	.title("Projects")
	.action(h.icon.name("plus"), Msg.PressedCreate())
	.children(
		h.item
			.key(channel.id)
			.title(channel.name)
			.leading(h.icon.name("hashtag"))
			.badge(unread)
			.emphasized(unread > 0)
			.selected(channel.id === model.selectedId)
			.on("press", Msg.PressedChannel({ id: channel.id })),
	)
```

### How the builders compile (constraints from the renderer)

The renderer creates an element from its tag alone, inserts its children, and only then sets its
props (Effect UI's renderer kernel). Props are opaque values compared with `===`; only children render and
only handlers dispatch (`View.ts`). So:

- **Slots and actions are child elements.** `.leading(x)` appends a child `ts:slot` named `leading`
  holding `x`; `.action(icon, msg)` appends a child `ts:action` with the handler; `.fallback(x)` appends a
  `ts:slot` named `fallback`. Only plain data (strings, numbers, booleans, option names) are props.
- **A tag's structure is fixed when it is created.** A host builds the element's own nodes at create
  time with one content parent for its children; what props change later (link vs button, an icon) the
  host swaps inside the element's own nodes. `parentOf` and `nextOf` only ever see the element's outer
  node.
- **Array or object props are avoided** (they re-send every render); where unavoidable, the native host
  deep-compares before sending.

### Rules

- Props are content (text, icon names, counts) and named options from closed sets, never CSS,
  classes, colours, sizes or spacing values.
- Events are semantic (`press`, `longPress`, `change`, `submit`, `reachStart`, `reachEnd`, `dismiss`),
  with typed plain-data payloads. Each host maps them from its own input.
- Every builder inherits `attr`, `attrs`, `prop` and `h.el` from `View.ElementBuilder`. The vocabulary
  overrides them as `never` where the types allow, and a lint rule (`hazel/no-raw-escape`) bans them in
  shared screens. "Parity by types" means types plus this rule.
- A primitive lands only with its web renderer, its Swift renderer and its conformance fixtures.
- Adding a prop or state to an existing primitive beats adding a primitive.

### Platform extensions

```ts
// packages/ui/src/extensions/MeshBackground.ts
export const MeshBackground = Tessera.extension({
	name: "MeshBackground",
	props: Schema.Struct({ colors: Schema.Array(TokenColor), speed: Schema.Finite }),
	events: { Tapped: {} },
	platforms: ["ios"],
})

// in a shared view
h.extension(MeshBackground, { colors: ["brand.500", "brand.300"], speed: 0.4 })
	.on("Tapped", Msg.TappedBackground())
	.fallback(h.frame.surface("muted")) // optional
```

- **iOS:** `HazelUI.register("MeshBackground") { props, send in MeshBackgroundView(props) }`. Codegen
  turns the props Schema into a decodable Swift struct. Shaders, MapKit, RealityKit, anything SwiftUI hosts.
- **Web:** `registerWebExtension(MeshBackground, (container, props, send) => ...)`: a canvas, WebGL, a
  third-party widget, or a mounted `Html` component for a web-only panel.
- Every host creates the extension's placeholder node. A host that implements it draws there and
  ignores the fallback slot; a host that does not draws the fallback slot, or nothing.
- A platform listed in `platforms` must register it: each host checks at startup, and a test compares
  the generated manifest with what each platform registered.
- Props are data; colours and sizes are token names, never raw values. Events come back typed.
- An extension implemented on every platform that a second screen wants is promoted to a primitive.
- Non-drawing platform behaviour (haptics, share, clipboard) is a platform service.

## Design language

Most styling is decided before a view is written: two people building two screens get the same
result without talking, and a screen cannot drift from the system by accident.

**What primitives decide, always:** type per role (font, size, weight, line height, tracking), colour
per state, heights, paddings and radii, icon sizes and alignment, spacing between a primitive's own
parts, press, hover, focus and disabled states, selection, and motion.

**What containers decide:** the rhythm. A `section` spaces its header and rows, a `list` its rows, a
`screen` its margins and sections, a `stack` its children from its `density`. A view picks a container,
not a gap.

**What the host decides:** the size class (`compact` on phones and narrow windows, `regular` on wide
ones), which replaces today's `sm:` and `max-md:` branches. Recipes may vary by size class; views never see it.

**What a view chooses:** what each thing is and its state, from closed sets. The v2 sets below were
widened after checking them against today's kit (`button.styles.ts`, `badge.styles.ts`, text sizes in
use); Phase 1 re-derives them from the message row, composer and sidebar before they freeze.

| Choice           | Options (proposed, closed)                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `text.role`      | `body`, `label`, `caption`, `title`, `display`, `code`, `overline`, `kbd`                                                            |
| `text.tone`      | `default`, `muted`, `subtle`, `accent`, `success`, `warning`, `danger`, `info`                                                       |
| `text.strong`    | on or off (the one weight choice a view has; an author name, an unread row)                                                          |
| `button.variant` | `primary`, `secondary`, `outline`, `ghost`, `warning`, `danger`, `chip` (on with `selected`)                                         |
| `button.size`    | `large`, `regular`, `small`, `xsmall`; `iconOnly` makes it square, `circle` makes it round                                           |
| `badge.tone`     | `neutral`, `accent`, `success`, `warning`, `danger`, `info`                                                                          |
| `badge.style`    | `solid`, `outline`, `quiet` (today's `muted` is `neutral` + `quiet`)                                                                 |
| `badge.size`     | `regular`, `small`; `pill` rounds it fully                                                                                           |
| `stack.density`  | `tight`, `compact`, `regular`, `relaxed`                                                                                             |
| `frame.surface`  | `none`, `card`, `inset`, `muted`, `overlay`, `danger`, `flush`, `hint`                                                               |
| `avatar.size`    | `regular`, `medium` (the kit's `md`), `large`; `avatarStack.layout` `row`, `pair`                                                    |
| `item` rows      | `unread` (`none`, `pip`, `dot`), `titleLines` and `subtitleLines` (`1`, `2`), `leadingSize` (`regular`, `large`, `conversation`)     |
| `section.style`  | `sidebar`, `tree` (the channel sidebar), `list` (a phone list), `sticky` (the inbox)                                                 |
| `screen.surface` | `sidebar`, `page` (a phone tab under its top bar)                                                                                    |
| `iconTile.tone`  | `neutral`, `accent`, `success`, `warning`, `danger`                                                                                  |
| states           | `selected`, `emphasized`, `disabled`, `loading`, `destructive`, `linked` (host-set), plus each primitive's own (`message.pinned`...) |

Rules:

- Defaults are the common case. If most call sites pass the same option, it becomes the default.
- New options are design decisions: the user reviews them; they land in the recipes with both
  renderers and a gallery entry.
- When an agent needs an option that does not exist, it uses the nearest one, marks the call with
  `// HAZEL-GAP(<id>): <what is needed>`, and appends the gap to `packages/ui/GAPS.md`. It never waits
  and never invents an option. The user resolves the ledger.
- No escape hatches in shared screens: no `style`, classes, raw numbers or colours.
- Composite patterns are primitives, filled through slots. A one-off layout that no primitive covers is
  a governed `h.custom` composite (see "Settled with the user"), never ad hoc styling.
- The gallery (web page and iOS screen, generated from the conformance fixtures) shows every primitive
  in every option and state, in both themes and size classes. It is the reference for what the system
  can say.

### Adaptive layout and touch behaviour (phase 5)

A page never knows which device it is on: shared screens take no `isMobile`, and
`hazel/no-device-branch` fails a page that asks. A page says what matters and what the user can do;
the size class and the platform decide how it is drawn and which gesture reaches it.

- **What matters:** `regularOnly` (a hint, a secondary button, a page header a phone's bar replaces)
  and `compactOnly` (what a phone shows in its place); `button.compactIconOnly`; `stack.axis("reflow")`
  for a row that stacks on a phone. Recipes resolve them per size class.
- **What changes shape:** `popover.compactSheet` is a sheet on a phone; `screen.compactBack` shows
  back only where screens stack, and the screen drops inline crumbs on a phone by itself; `splitView`'s
  `detail` is a sheet on compact.
- **What the user can do:** `item.rowActions` lists a row's actions once. Touch hosts give swipes
  (`edge`) and a long-press menu; pointer hosts give hover buttons (`primary`) and a right-click menu
  with key hints. `list.refreshable` is pull to refresh on touch and nothing with a pointer.
  `sheet.detent` and `persistent`, `textField.submitLabel` and `screen.largeTitle` are the phone's
  idioms; a host without the idea ignores them.
- **Feedback and system actions** are services (`Haptics`, `Share`, `Clipboard`, `Files`): each host
  implements them, a host without one does nothing or falls back (share copies the link). Controls
  play their own haptics from their renderers.
- **Structure:** only the route registry (`app/screens.ts`) picks a different page for a stacked
  layout (`PageInputs.layout`: the phone app, the web's narrow layout), as the channel list is the
  phone's Home and the cards page a wide screen's.

A behaviour a page needs that no option covers is a gap (`HAZEL-GAP`), as any other.

## Style layer

- **Tokens** (`src/style/tokens.ts`): colours by role with light and dark values, the type scale,
  spacing, radii, durations and curves.
- **Recipes** (`src/style/recipes/<primitive>.ts`, one file per primitive, owned with the primitive):
  per variant, state and size class, which tokens apply.
- **Motion** (`packages/ui/MOTION.md`): the closed set of named motions taken from today's app, which
  primitive plays which (`recipe.motion`), and Reduce Motion; codegen emits CSS and Swift for both.
- **Supported CSS features** (fixed in C3): what a recipe can express, so lane D does not discover gaps
  late. Today's kit uses `color-mix`, pseudo-element hit areas, `forced-colors`, child-slot selectors
  and breakpoints; each is either a recipe feature or moved into the web renderer of that primitive.
- **Icons:** the web's own set (`web/src/icons`), exported as SVGs for the web and a template
  asset catalog for iOS (the spike's `scripts/export-icons.ts`).

Codegen (`bun run --cwd packages/ui ui:generate`) writes `tokens.css` and `Theme.swift`; CI fails when
they are stale. Only the integrator commits regenerated files.

**Parity is against today's kit, not against the recipes.** Seeds come from `styles.css`, the
`*.styles.ts` files and what the hybrid shell measured on the live page. The gallery
renders each `hazel` primitive (the page parity harness, `compare-pages.ts`, was removed once the old
web pages were gone; its strips stay in `docs/hazel-ui-screens/phase4/<id>/`). Comparing rendered CSS with the recipe that produced it would
prove nothing.

## Hosts and the wire

### Web host (`@hazel/ui/web`)

- Wraps the host from `BrowserHost.layer()`, which keeps `Html.Host` and the document services
  (visibility, connectivity, global events, animation frames, media queries). `ts:*` tags get the
  structure their renderer builds (with `data-ts` and option attributes the generated CSS targets);
  any other tag passes through to the browser host.
- A `hazel` root cannot use `BrowserHost.mount` (it requires an `Html` root), so it mounts with
  `Renderer.mount`. That loses `BrowserHost`'s default `HtmlScheduler`, hot reload, devtools pause and
  paint, and hydration. The web host provides the scheduler itself; hot reload and devtools are
  accepted losses until upstream supports custom roots (raise it with Effect UI).
- Islands mounted with `head: false`, while the old web app owned the document head.
- Hover, focus rings, keyboard and ARIA belong to each primitive's web renderer.
- The host Layer must outlive the mount: providing it to `Renderer.mount` alone closes BrowserHost's
  scope, which removes its listeners, and clicks stop silently. Mount through `withWebHost`
  (`src/web/mount.ts`). The scheduler is `HtmlScheduler.make()` (`makeDefault` is not exported).
- Slots are placed with CSS, not by moving nodes: `nextOf` needs every renderer child as a sibling inside
  the one content parent, so the content parent is `display: contents` and grid or order rules place
  the slots.
- An extension draws only once it has both its name and its props: props arrive one at a time after
  create.

### Native host (`@hazel/ui/native`) and the wire

One batch per flush: `{"v": 3, "seq": n, "ops": [[name, ...fields]]}`. `seq` is exactly the previous plus
one, and Swift rejects a gap. Ids are numbers the host assigns; 0 is the root. A `props` value of `null`
deletes that key. `remove` frees the whole subtree; `insert` of an existing or detached id moves it.

| Op        | Fields                                                                             |
| --------- | ---------------------------------------------------------------------------------- |
| `create`  | id, tag                                                                            |
| `props`   | id, changed props as JSON (deduped by value; controlled props carry a revision)    |
| `text`    | id, text                                                                           |
| `insert`  | parent id, id, before id or null                                                   |
| `remove`  | id                                                                                 |
| `events`  | id, event names it handles                                                         |
| `detach`  | id (a kept-alive subtree held outside the tree, from `createContainer`)            |
| `command` | request id, node id, name (`focus`, `blur`, `scrollTo`, `measure`, `select`), args |
| `style`   | number, `{e: entries}`, once and before the first element with it (v3)             |

A `style` prop is the number of its style, or `{s, d}` with the values set while rendering in `d`. A
reset batch declares every style again. Tessera's Swift package reads the same wire, so the npm and the
Swift pin must name the same commit: a build that speaks another version refuses the batch.

Swift sends back `["fire", id, event, payload, seq]` and `["reply", requestId, ok, result]`, one JSON
array each, to `__hazel.receive(json)`.

**Recovery.** A batch Swift refuses (a gap, an unknown node) would leave every later one out of order. So
Swift sends `["resync", lastSeq]` once and drops batches until JS answers with a reset batch
(`"reset": true`): the whole tree as creates, props, text, events, inserts and detaches, plus any command
in a batch after `lastSeq`. Swift takes it at any `seq`, keeps each node that stays with the same tag (the
same `Node`, so its view, handlers and scroll stay), takes its fields from the batch, and frees the rest.
A refused reset, or a fourth refusal within a minute, is not asked again. Debug builds show what happened
in a banner (`TreeDiagnostics`). Commands reach the
host through `Renderer.Refs` and the vocabulary's `Host` service, as `OpenTui` does; the spike stubbed
them; `Tessera.Host`'s commands return Effects that resolve on the reply. The protocol is versioned
(`WIRE_VERSION`), and Swift refuses an unknown version. `src/native/wire.ts` is the single source;
`HazelUI/Wire/Wire.swift` mirrors it by hand, and both decode the shared goldens to the same canonical
text (C2).

- **Controlled props** are re-sent by the renderer on every patch; the host drops repeats.
- **Text fields use a revision pair (G5).** The field keeps `n` (its own edit count) and `e` (the last
  Model edit it applied); the Model keeps `{text, rev, edit}` in a `TextField.State`. Field edits send
  `change {value, rev: n, edit: e}`; the Model takes a change only if its `edit` matches its own; a Model
  edit (clear, transform) bumps `edit`. The field ignores a value with `m < e`, or `m == e` and `r < n`;
  applies it when `r >= n`; and when `m > e` but `r < n` rebases (appended keystrokes are kept on the
  Model's text) and sends the result. The host only forwards the pair and never lets it go backwards.
- **Rich rows cross as data (G7).** A `message` is a leaf whose content (rich text runs, reactions,
  attachments) is a structured prop; native measures and draws it. Batches reach Swift as UTF-8 bytes,
  not strings: the JS-to-Swift string conversion was the main decode cost, not JSON parsing.
- **Ops outside a flush** (a failure's fallback placed between flushes) are sent by the host on its own
  next microtask rather than waiting for the next `commit`.

### Swift (`HazelUI`)

- `Runtime` (proven in G4): a `JSThread` with its own run loop and a `JSEngine` confined to it, with an
  `onContextReady` hook where platform services install; one JavaScriptCore context on that thread; timers, `console`, `TextEncoder`/`Decoder`,
  `queueMicrotask`; an Effect `Scheduler` that runs in JS rather than hopping through `setTimeout(0)` into
  Swift. Batches hop to the main actor. Native never needs a synchronous answer from JS.
- `Tree` (proven in G8): one `@Observable` class per node holding props, text, child ids and events; the
  node table itself is not observed, so creating or removing nodes never reaches unrelated views;
  child lists are their own small views, so a parent's header does not redraw when its children change.
  Decoding is safe off the main actor and should run on the JS thread; it is about 80% of mount cost.
- `Primitives/<Group>/Hz<Tag>.swift`: one SwiftUI view per tag, reading `Theme`. The `EffectUiSpike` app
  depends on the package for its runtime and wire since C0; its own snapshot tree and views go in S0.
- `Extensions/`: the registry and the manifest check.

### Platform services

From D0 (`@hazel/client-data`, exports `.`, `./platform`, `./web`). Each is an Effect service with a web
implementation; the Swift-backed ones come with G3.

| Service                                          | Web                                                    | iOS                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `Ids`                                            | `crypto.randomUUID`                                    | `UUID().uuidString`                                                                 |
| `KeyValue`                                       | `localStorage`                                         | `UserDefaults`                                                                      |
| `Sockets`                                        | `WebSocket`                                            | a `WebSocketLike` bridge over `URLSessionWebSocketTask` (subprotocols, close codes) |
| `Connectivity`                                   | window `online`                                        | `NWPathMonitor`                                                                     |
| `Session` (token, invalidate, RPC authorization) | the app's access-token and session-bearer code         | keychain session and token exchange, sends a bearer                                 |
| `LocalCache`                                     | wa-sqlite on OPFS, Web Locks, IndexedDB channel states | native SQLite behind the existing `LocalCacheHost`                                  |
| `HttpClient` (Effect's)                          | `FetchHttpClient` with credentials                     | a URLSession `HttpClient` layer                                                     |
| `ClientDataConfig`                               | `apiUrl()`, retry policy                               | the chosen server URL                                                               |

**Runtime baseline, not services:** `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`,
`queueMicrotask`, `console`, `performance.now`, `TextEncoder`/`TextDecoder`, and for Effect's HTTP client
`URL`, `URLSearchParams`, `AbortController`, `AbortSignal` (the sync heartbeat, Effect and TanStack DB call
them directly). The iOS runtime installs them before loading anything.

Still browser-bound: the lib's `events.ts` sends session-rejected events with `window.dispatchEvent`
(guarded); iOS needs another path. Haptics, clipboard and share are UI platform services (extensions
or Commands), not data-layer ones.

## The web shell

The web app's root is an Effect UI component (`apps/web/src/root/app.ts`), mounted on the
web host with Effect UI's `BrowserRouter` (`entry.ts`). It owns the boot, the session and its gate,
organization selection, routing (today's route table `src/route.ts` behind the Router's `Routes`
contract, `root/routes.ts`, so every URL and redirect is today's), the theme, the keys, the
notification sinks and the page frame (`root/frame.ts`: nav rail, dock and main column; on a phone
the column, top bar and tab bar, with today's markup and classes). Its decisions are pure functions
in `root/logic.ts`, ported from the previous app's root.

Every page is an Effect UI component (`root/native-pages.ts`): the shell draws the route's page where
the frame shows it, and a new page is one entry there. The old framework left the repo on 2026-11-29; there is
no adapter, embedded host or page registry any more.

The sidebars, the DMs list, the modal, the command palette, the toasts and the assistant panel are
children of the shell, with their Layers on the shell's Router and the app's ClientData
(`root/children.ts`, `root/modals.ts`, `root/palette.ts`, `root/toasts.ts`, `root/assistant.ts`).
What a child or a page asks of the shell from outside its view (a page's `AppRequest`, Activity's
"Mark all as read") goes over `root/bus.ts`.

## Testing

- **Unit:** components on Effect UI's `TestHost`.
- **Conformance fixtures** (`packages/ui/src/conformance/fixtures/<tag>/<name>.json`, schema in
  `src/conformance/schema.ts`): trees with wire props, axes of options, ARIA expectations and a kit
  counterpart. The web renders them in the browser runner (`test:web`: screenshots, ARIA, pixel diff
  against today's kit); Swift renders them in `SnapshotTests` on the pinned simulator `hazel-ui-ci`
  (`test:hazelui`). Both compile a tree the same way (`compile.ts`, checked against the native host).
- **Wire goldens:** op streams for mount, prop change, keyed reorder, removal, detach, commands; Swift
  decodes the same files.
- **Performance bar:** 120 fps with no dropped frames on the 3,000-message channel, on a device, typing
  included. Each screen PR logs `FrameMonitor` numbers and op counts per interaction.
- **Page shots:** the `packages/ui` gallery (`test:web`) and HazelUI's snapshot lanes. The island and
  page parity harness (`compare-pages.ts`) is removed; its strips stay under `docs/hazel-ui-screens/`.
- **Every screen PR** carries web and iOS screenshots from the gallery harness, light and dark.

## Phases and work packages

Serial until the risky parts are proven and the shared scaffolding exists; parallel after.

### Phase 0: gates

Short spikes on the spike branch, in this order. A failed gate changes this document before anything
else starts.

| Gate | Question                                                           | Done when                                                                                                                                                                                                                                                       |
| ---- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1   | Does a typed `hazel` vocabulary work on both hosts?                | `ts:` tags with slot children, a link-vs-button prop swap, an iOS-only extension and a web-only extension: the browser draws the web parts and the placeholder, iOS draws the native parts and the fallback, both from one component; JSON props cross the wire |
| G6   | Codegen and parity                                                 | recipes for `item`, `section` and `button` generate CSS and Swift; the gallery pixel-diffs the `hazel` versions against the old kit's components in both themes within tolerance                                                                                |
| G4   | JavaScriptCore on its own thread, on a device                      | measured JS cost without JIT for mount and update of the channel list; presses and batches cross threads with no dropped frames while JS is busy for 50 ms; the JS-side scheduler is in place                                                                   |
| G8   | Per-node observation in Swift                                      | changing one row's prop redraws only that row (Instruments or a render counter), on a 500-row tree                                                                                                                                                              |
| G7   | Native message list                                                | 3,000 messages with `richText`, reactions and attachments in a native `list`: prepend older pages with anchoring, stick to bottom, 120 fps flings on a device; settles who windows rows (JS or native) and what a row costs on the wire                         |
| G5   | Controlled text through the wire                                   | typing fast into a native `textField` bound to Model never loses or reorders characters, with the revision scheme above                                                                                                                                         |
| D0   | Data package extraction (not a gate, a prerequisite for G2 and G3) | `@hazel/client-data` holds collections, live queries and sync with platform services injected; `web` uses it unchanged in behaviour                                                                                                                             |
| G2   | An island inside the old web app                                   | the channel list mounts in `web` over `@hazel/client-data`, updates live, and passes the island checks above                                                                                                                                                    |
| G3   | Data layer in JavaScriptCore                                       | the iOS app shows live channels from a dev backend through the Swift-backed services; no browser API left unprovided                                                                                                                                            |

### Phase 1: contracts (one agent, user-reviewed)

- **C0 Scaffold:** `packages/ui` and `packages/client-data` packages, the `HazelUI` Swift package and its
  `project.yml` entries, glob registries, stub generated files, every dependency installed once. After
  C0 no lane touches `bun.lock`, the root `package.json`, `project.yml`, CI files, generated files or
  lint baselines; the integrator does.
- **C1 Vocabulary API:** every tag's builder, props, slots, events, states and options as types,
  `Tessera.extension`, the `never` overrides and the `hazel/no-raw-escape` lint rule.
- **C2 Wire:** op, command and reply types, `WIRE_VERSION`, golden streams.
- **C3 Style schema:** tokens and recipe shapes, the supported CSS features, codegen interfaces.

Exit: the message row, the composer, the channel sidebar and a settings form type-check against C1
using only defaults, the closed sets and `HAZEL-GAP` markers; the user has reviewed the sets and the
gap list. What the screens needed changes the sets now, not during the lanes.

Result (branch `t3/hazel-ui-contracts`): `packages/ui/CONTRACTS.md` summarises C0 to C3 and each lane's
verification command; `packages/ui/GAPS.md` lists the 25 gaps the four screens marked.

### Phase 1.5: harness (one agent, serial)

- **E Conformance harness and gallery:** the fixture JSON schema; the browser runner in CI; a macOS CI
  job with the exact `xcodebuild test` command, a pinned simulator, snapshot storage and tolerance; the
  gallery on both platforms; one command per lane to verify its work. After E, every "done when" below
  names a command that passes or fails without the user.

Result (branch `t3/hazel-ui-harness`): the user's contract decisions applied (`CONTRACTS.md`,
"Decisions"; every gap resolved in `GAPS.md`; new tags `progress`, `emptyState`, `emojiPicker`; readable
row keys); fixtures for every tag; `test:web` and `test:hazelui`; galleries at `fixtures.html` and
`-HazelScreen gallery`; `.github/workflows/hazel-ui.yml`; every tag has a stub on both platforms.
`packages/ui/LANES.md` is the brief each lane starts from, with its one verify command.

### Phase 2: lanes (parallel)

Each lane owns only the paths listed and verifies with its own command, never the whole suite.

| Lane                                                     | Owns                                                     | Done when                                                                                                                                |
| -------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| A1 Web: layout and content                               | `src/web/primitives/{layout,content}/`                   | fixtures pass in the browser runner, pixel diffs within tolerance                                                                        |
| A2 Web: controls                                         | `src/web/primitives/controls/`                           | same, plus keyboard and ARIA checks per control                                                                                          |
| A3 Web: overlays and focus                               | `src/web/primitives/overlays/`, `src/web/focus/`         | same, plus focus trapping and return, stacking with the old app's hosts                                                                  |
| A4 Web: structure and list                               | `src/web/primitives/{structure,list}/`                   | same, plus list virtualization and anchoring                                                                                             |
| A5 Web: chat primitives                                  | `src/web/primitives/chat/`                               | same, against today's message row in the gallery                                                                                         |
| B Native host (TS)                                       | `src/native/`                                            | goldens pass, commands and replies round trip, nodes freed on removal, extensions cross with typed props                                 |
| S0 Swift: Tree and registry (first, then the rest start) | `HazelUI/Tree/`, `HazelUI/Extensions/`, `EffectUiSpike/` | goldens decode and apply, per-node observation holds (G8), manifest check works, the spike app draws through `TreeView`                  |
| S1 Swift: layout and content                             | `HazelUI/Primitives/{Layout,Content}/`                   | snapshot fixtures pass                                                                                                                   |
| S2 Swift: controls                                       | `HazelUI/Primitives/Controls/`                           | snapshots pass, text-input stress test passes                                                                                            |
| S3 Swift: overlays                                       | `HazelUI/Primitives/Overlays/`                           | system components, snapshots pass                                                                                                        |
| S4 Swift: navigation and structure                       | `HazelUI/Primitives/Structure/`                          | route and `NavigationStack` stay in sync both ways, tab bar, split view                                                                  |
| S5 Swift: list and chat primitives                       | `HazelUI/Primitives/{Collections,Chat}/`                 | G7's numbers hold with the real primitives                                                                                               |
| D Tokens and recipes                                     | `src/style/tokens.ts`, `scripts/`                        | every token and option filled from the seeds, generated files current; recipe files are written by the primitive's lanes, D reviews them |
| F Platform services                                      | `packages/client-data/src/platform/`, `HazelUI/Runtime/` | every service in the list, web and Swift implementations, G3 still passes                                                                |

### Phase 3: screens (one lane each)

In order of risk: channel list, DMs, activity, channel (message list), composer (split into three
packages: shared draft state, the web editor on ProseMirror, the native text view), threads, search.
Each: the component in `hazel`, its island, gallery screenshots on both platforms in both themes,
performance numbers.

### Phase 4: the rest

Superseded by the user's decision (2026-11-26): the whole web app moves to Effect UI on the `hazel`
vocabulary, with none of the old framework left and no screen twice. The plan, inventory, contract wave and lanes are
in `docs/hazel-ui-phase4.md`.

## Rules for implementing agents

- Read this document, `docs/cross-platform-ui.md`, `CLAUDE.md` and `AGENTS.md` first. Effect UI's guide
  is `node_modules/@effect/ui/ai-docs/` and its `LLMS.md`; read the installed source, not memory.
- Touch only your lane's paths. Never edit `bun.lock`, the root `package.json`, `project.yml`, CI files,
  generated files or lint baselines, and never run `ui:generate` or the formatter repo-wide.
- No new dependencies; ask the integrator.
- A contract change is a proposal to the contract owner, never made in a lane. The user reviews
  contract proposals; lanes keep working with a `HAZEL-GAP` marker meanwhile.
- No raw colours, sizes or classes in views or Swift primitives: everything comes from `Theme` and
  recipes. Missing options follow the `HAZEL-GAP` rule.
- Verify with your lane's command from phase 1.5, plus `bun run typecheck` for the packages you touched.
- One PR per lane, based on the contracts branch, rebased before review. Screenshots come from the
  gallery harness, not ad hoc.
- Effect UI is pinned to one pkg.pr.new commit across the repo; bumping it is its own PR.
- Silence `experimentalApiUsage` per file with `// @effect-diagnostics experimentalApiUsage:off`.
- Follow `CLAUDE.md`'s Effect rules and the knip and oxlint gates.

## Risks

| Risk                                               | Mitigation                                                                                                                                                                                                                   |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Effect UI is a public preview and changes under us | one pinned commit, bumps as their own PRs; the vocabulary isolates screens from most of its API                                                                                                                              |
| JavaScriptCore without JIT is too slow on a device | G4 on a device before contracts; keep JS work per interaction small (per-component renders, deduped props); native owns scrolling and typing                                                                                 |
| Native rich-text list misses the frame budget      | G7 before contracts; if it fails, keep the hybrid's web-laid-out list for messages and revisit                                                                                                                               |
| Web regressions moving from Tailwind to recipes    | pixel diffs against today's kit per primitive and per screen                                                                                                                                                                 |
| The closed sets do not fit real screens            | sets derived from the hardest screens in phase 1; `HAZEL-GAP` ledger instead of ad hoc styling                                                                                                                               |
| Vocabulary bloat                                   | props and states before primitives; a primitive lands only with both renderers and fixtures                                                                                                                                  |
| Lanes collide on shared files                      | C0 scaffold, glob registries, per-primitive recipe files, an integrator for shared files                                                                                                                                     |
| Two frameworks in the web app during islands       | islands share the data package, not state; the old app owned routing and the head                                                                                                                                            |
| Lost hot reload and devtools for `hazel` roots     | accepted for now; raise custom-root support upstream                                                                                                                                                                         |
| Native mount decode cost                           | decode on the JS thread; pass batches as UTF-8 bytes (G7 cut a 3,000-message decode from 127 ms to about 35 ms)                                                                                                              |
| No JIT on a device                                 | measured with JIT off on the simulator (G4): about 4.5x on tight loops, little on mount or a single update; 100 separate JS turns cost about 45 ms, so coalesce socket frames into one turn. Still to measure on a device    |
| 120 Hz scrolling of rich rows                      | G7 on the simulator: 0 dropped frames over 20 flings, worst main-thread turn 7.3 ms against an 8.3 ms budget, but the simulator runs at 60 Hz; measure on a device, fall back to the hybrid's web-laid-out list if it misses |
| Rows drawn as bitmaps                              | about 1 MB per row at 3x (cache capped at 64 MB); text selection and per-span accessibility need their own work before the channel screen ships                                                                              |

## Settled with the user (2026-11-26)

- **Governed composites: yes.** Screens may use `h.custom("Name")` composites built only from
  primitives, tokens and the closed options, registered in one file (`packages/ui/src/custom/`) with a
  gallery entry. A lint rule caps their number; only the user raises the cap. A composite never takes
  raw styling. A composite a second screen wants is a candidate primitive.
- **`text.strong`: yes,** as the only weight choice a view has.
- **Defaults until the user says otherwise:** shared screens live in `apps/shared-screens`; the iOS app
  keeps the web-view fallback for unconverted screens during the transition; names are `hazel`
  (runtime tags `ts:*`), `@hazel/ui` and `@hazel/client-data`.
- **`selected` is the channel row's active look:** the stronger wash (`wash-strong`), medium weight,
  default text colour. It is what the app shows on its most-used screen; the kit's purple `isCurrent`
  does not render as designed today (twMerge drops its tint). One selected look across the system.
- **Set additions from G6** (cases today's kit has): `button.size` `large`, `circle`; `badge.style`
  (`solid`, `outline`, `quiet`) and `pill`. Button line height per size is a recipe field, not an option.
- **Default row weight is the app's (medium):** every real channel row renders at 500 because it is a
  link; the kit's unlinked row at 400 is the outlier. Recipes follow the app.
- **The selected row's faux-medium stroke is web only;** iOS uses medium weight.
- **`ts:stack`** (a plain column, no options) joins the vocabulary: a root needs one element (G2).
- **Order:** the phase 0 gates run first, in parallel where they do not share files. Lanes start only
  after the gates pass and the contracts are reviewed.

## Gate results

| Gate | Result | Branch           | Notes                                                                                                                                                                                                                                                               |
| ---- | ------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1   | pass   | `t3/hazel-ui-g1` | one `hazel` channel list in Chromium and on iOS; extensions draw or fall back per platform; prop changes send only changed keys, reorders only moves; 11 type tests for the escape hatches (`h.el` is typed `never` but exists at runtime: the lint rule closes it) |
| G6   | pass   | `t3/hazel-ui-g6` | 178 of 178 kit-vs-hazel pairs within tolerance (both themes, size classes, hover); a one-step colour change fails it; generated Swift colours match the live page                                                                                                   |
| D0   | pass   | `t3/hazel-ui-d0` | `@hazel/client-data` with 8 platform services; loads and live-queries in node with browser globals removed; web app unchanged (3,275 tests); old import paths are re-export shims for now                                                                           |
| G8   | pass   | `t3/hazel-ui-g8` | one-row change redraws one row in 500; 3,000-row mount 21 ms decode + apply (Release, simulator)                                                                                                                                                                    |

| style | done | `t3/hazel-ui-style` | both hosts draw from generated `tokens.css` and `Theme.swift`; selected look and set additions in; 334 of 334 pixel pairs within tolerance |
| G2 | pass | `t3/hazel-ui-g2` | the channel list as an island in the real app over `ClientData`: live updates, navigation, focus order, keybindings, theme switching, preflight; overlays partial (no overlay primitives yet); shared screens live in `apps/shared-screens` |
| G3 | pass (simulator) | `t3/hazel-ui-g3` | `ClientData` in JavaScriptCore over URLSession HTTP and WebSocket against a local fixture server; a server change is one 64 B op; Session and LocalCache stubbed (no keychain, in-memory cache); bundle with the data layer 785 KB minified |
| G4 | pass on simulator, device to do | `t3/hazel-ui-g4` | JS on its own thread: press round trip about 1 ms with JIT off; a 50 ms JS stall drops 1 to 2 of 840 frames (same as no stall) vs 13 to 15 of 63 on the main thread; the JS-side scheduler removes host timer hops |
| G5 | pass (simulator) | `t3/hazel-ui-g5` | revision pair; 87 fast characters with 30 ms injected latency came out exact, transforms and clear-on-submit included; IME composition untested |
| G7 | pass on simulator, device to do | `t3/hazel-ui-g7` | rows as data (option C) chosen over full trees (A: 11x bytes, 2x memory) and JS windowing (B: placeholders while scrolling); anchoring on prepend pixel-identical, stick to bottom works, one-row redraw per update |

All are merged into `t3/effect-ui-native-spike`, and the integrated app was checked live: JavaScript on its
own thread, Swift networking, a server change arriving as one op. Simulator only: no physical device so
far, so G4 and G7 still need one device run each before the contracts freeze.

## Phase 2 status (2026-11-26)

All 14 lanes are merged into `t3/effect-ui-native-spike` (A1 to A5, B, D, F, S0 to S5). On the merged
tree every lane's verify command passes: the web runner's conformance cases with zero known diffs
against today's kit, 31 HazelUI test suites with every Swift snapshot in Inter, typecheck in all five
packages, `ui:check`, the CI lint command, and both iOS builds (fixture demo and live data). Merge-time
fixes worth knowing:

- `GAPS.md` conflicts on every merge; the integrator uses a local `merge=union` attribute for it.
  `known-diffs.json` merges as the intersection of both sides.
- The web host's command table (`src/web/host.ts`) is shared by A2, A3 and A4; combine, never pick a side.
- A recipe-only text step `reading` (16/24 at every width) keeps the message row equal to today's.
- iOS fixtures added in a web lane's folder can expose web bugs (a text menu trigger was not a button).

Still open before Phase 3 screens ship:

- **No physical-device run yet:** G4 (no-JIT cost) and G7 (120 Hz) are simulator numbers.
- **The CI workflow has never run on GitHub;** macOS snapshots may need re-recording on the runner.
- **Untested by automation:** real keyboard typing and IME, opening touch-only menus, dismissing a sheet.
- **Gaps:** the open ones are under "Open" in `packages/ui/GAPS.md`. The parity pass (2026-11-26)
  resolved the 48 that the lanes and the phase 3 screens raised (`GAPS.md`, with the lane implementing
  each); its fixtures wait on those lanes with `pending`. Recipes gained `weight` (semibold, bold),
  `uppercase`, `textAlign`, `lineClamp`, `overflow` and `align: "end"`; keys reach the hosts as the
  wire prop `key`.
