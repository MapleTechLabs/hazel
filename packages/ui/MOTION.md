# Hazel UI motion

`src/style/system.ts` links the shared control sheets and Hazel's app modules once.
Both generators use `hazelSheets`. CSS selectors choose a track by trigger, part,
backdrop, options and size class. In Swift, `TesseraTheme.Motion.binding` matches
the trigger, part, backdrop and options. A binding contains a base track and may
include a regular-width override. `HazelMotion.spec` picks the track for the current
size class and applies any stagger for list spinners and typing dots.

The system owns native sheet presentation. For inline sheets, placement selects
the entry motion, including a drop for `placement="top"` at regular width.
The panel's final position stays the same.

The UI package pins the sheet compiler independently while the installed native bridge
uses the 0.3 wire protocol. Import style definitions through `@mapletechlabs/tessera-sheets`
and keep the host and vocabulary on the same runtime. Consolidate the pins and remove the
duplicate-package allowance when the native capability migration reaches the same revision.

## Today's motion (audit, 2026-11-26)

Sources: `apps/web/src/core/styles/styles.css` (`--animate-*`, `@keyframes`, the reduced-motion
rule), `core/components/ui/*.styles.ts`, `src/ui/*.ts`, the sidebar, rail and notification code.
Tailwind v4 in this app: `ease-out` is `cubic-bezier(0.23, 1, 0.32, 1)` and `ease-in-out`
`cubic-bezier(0.77, 0, 0.175, 1)` (overridden in `@theme`); `ease-in` is Tailwind's
`cubic-bezier(0.4, 0, 1, 1)`; a class with no `ease-*` uses Tailwind's default
`cubic-bezier(0.4, 0, 0.2, 1)` and, with no `duration-*`, 150ms. "Enter" below is CSS
`@starting-style` (`starting:`) unless it says keyframes.

### Overlays

| Where                           | What moves                                                                                                                                                        | How                                 | Duration                             | Easing                                                    | Exit                                   |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------ | --------------------------------------------------------- | -------------------------------------- |
| Menu, select, combo, popover    | panel opacity 0 to 1                                                                                                                                              | `popover.styles.ts` transition      | 150ms                                | ease-out                                                  | none (removed at once)                 |
| Context menu on a phone (sheet) | scrim opacity; panel opacity and 16px rise                                                                                                                        | `menu-view.ts` `PHONE_SHEET_*`      | 200ms                                | ease-out                                                  | none                                   |
| Emoji picker                    | panel opacity (a popover)                                                                                                                                         | `popover.styles.ts`                 | 150ms                                | ease-out                                                  | none                                   |
| Tooltip                         | opacity, 4px slide from the trigger's side (mirrored when the bubble flips under its trigger); for 300ms after one hides, the next shows at once with no entrance | `tooltip.styles.ts`                 | 150ms                                | ease-out                                                  | none                                   |
| Dialog (modal), command menu    | backdrop opacity; panel opacity and 16px rise                                                                                                                     | `modal.styles.ts`, `command-menu`   | 200ms                                | ease-out                                                  | none                                   |
| Dialog at `sm` and up           | panel opacity and scale 0.97 to 1 (no rise)                                                                                                                       | same                                | 200ms                                | ease-out                                                  | none                                   |
| Sheet (side panel)              | backdrop opacity; panel opacity and 100% slide                                                                                                                    | `sheet.styles.ts`                   | 200ms                                | ease-out                                                  | none                                   |
| Toast                           | opacity and 8px rise (8px drop from the top); a change of place in the stack glides                                                                               | `toast.styles.ts` + kit `Animation` | 200ms in, 150ms out; the glide 200ms | ease-out, ease-in; the glide ease-out                     | opacity and 8px drop; stays until done |
| Composer suggestions            | panel opacity and 8px lift over the field                                                                                                                         | `autocomplete-view.ts` `animate-in` | 150ms                                | ease-out (the popovers' curve; the seed's was CSS `ease`) | none                                   |

### Content, chat and fields

| Where                       | What moves                                                                           | Keyframes / transition                 | Duration            | Easing                              | Notes                                |
| --------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------- | ------------------- | ----------------------------------- | ------------------------------------ |
| Message arriving live       | opacity, 6px rise                                                                    | `message-enter`                        | 180ms               | `cubic-bezier(0.2, 0, 0, 1)`        | only `isEntering` rows               |
| Reaction pill appearing     | opacity, scale 0.6 to 1                                                              | `reaction-enter`                       | 220ms               | `cubic-bezier(0.34, 1.56, 0.64, 1)` | slight overshoot                     |
| Reaction count up           | the emoji pops to 1.3 at 45%                                                         | `reaction-pop`                         | 260ms               | same overshoot                      | only on a rise                       |
| Reaction count change       | the number rolls in from below (up) or above (down), 70% of its height, with opacity | `count-up`, `count-down`               | 180ms               | `cubic-bezier(0.2, 0, 0, 1)`        | clipped by `overflow-hidden`         |
| Channel loading skeleton    | the block fades in after 300ms                                                       | `skeleton-in`, `both`                  | 150ms + 300ms delay | ease (CSS `ease-out`)               | a fast load never flashes it         |
| Skeleton shapes             | opacity 1 to 0.5 to 1, looping                                                       | Tailwind `animate-pulse`               | 2s                  | `cubic-bezier(0.4, 0, 0.6, 1)`      | `skeleton.ts`, loops                 |
| Field error                 | opacity, 4px drop into place                                                         | `field-error-enter`                    | 200ms               | CSS `ease-out`                      | `field.styles.ts`                    |
| Indeterminate progress      | 40% segment sweeps from -100% to 250%                                                | `progress-slide`, infinite             | 1.6s                | CSS `ease-in-out`                   | the one sweep that loops             |
| Progress value              | width                                                                                | transition                             | 200ms               | linear                              | `motion-reduce:transition-none`      |
| Typing and AI thinking dots | bounce, staggered                                                                    | Tailwind `animate-bounce`              | 1s, infinite        | per keyframe                        | `banners.ts`, `layouts.ts`           |
| Spinners (loader, pending)  | rotation                                                                             | SVG `animateTransform`, `animate-spin` | 0.83s, 1s           | stepped, linear                     | not a hazel primitive yet            |
| Lookup answers              | blur 4px, 3px rise, opacity                                                          | `blur-in`, `blur-in-stagger`           | 260ms               | ease-out                            | customers page only; not a primitive |
| Embed error card            | 8px rise, opacity                                                                    | `error-enter`                          | 300ms               | `ease-out-cubic`                    | embeds only; not a primitive         |
| Status dot `isPulsing`      | pulse                                                                                | `animate-pulse`                        | 2s                  | as above                            | no hazel caller                      |

### Hover and press

| Where                               | Properties                                   | Duration | Easing   | Press                                                                             |
| ----------------------------------- | -------------------------------------------- | -------- | -------- | --------------------------------------------------------------------------------- |
| Button                              | background, border, colour, shadow, scale    | 150ms    | ease-out | `scale: 0.98` at once on press, eased back on release; the composer's send `0.96` |
| Badge                               | none: no state changes a badge               |          |          |                                                                                   |
| Sidebar row (`sidebar.ts` item)     | none: hover colours switch at once           |          |          | same colours as hover                                                             |
| Table row, composer suggestion      | none: the keyboard's highlight moves at once |          |          | a table row: same colour as hover                                                 |
| Section chevron (sidebar group)     | transform                                    | 150ms    | default  |                                                                                   |
| Activity row, its hover action      | colours; the action's opacity                | 150ms    | ease-out |                                                                                   |
| DM card row (`chat-index/cards.ts`) | colours                                      | 200ms    | default  |                                                                                   |
| Phone rows and tabs                 | colours, opacity                             | 100ms    | default  | `active:opacity-60`                                                               |
| Switch                              | the track's colours; the thumb's slide       | 200ms    | ease-out |                                                                                   |
| Select, text field                  | background, border, shadow                   | 150ms    | ease-out |                                                                                   |
| Toast action, dialog close          | background, scale; colours                   | 150ms    | ease-out | toast action `scale-[0.97]`                                                       |

### Counts

Today's sidebar, rail and activity count badges (`ui/count-badge.ts`) do not animate: the number is
replaced in place. The only rolling count is a reaction pill's. The contract applies that same roll
(`countUp`, `countDown`) to `item.badge` too, as the motion brief asked; it is the one place the hazel
web moves where today does not, and it is one recipe line to drop if the user prefers today's.

### Reduce Motion

`styles.css` collapses everything: under `prefers-reduced-motion: reduce` every animation and
transition takes 0.01ms and plays once (`animation-iteration-count: 1`), delays stay (a skeleton still
waits 300ms), and `blur-in-stagger` drops its delays. The contract keeps that rule:
`reducedMotion: "instant"`. On the web codegen writes it for `[data-ts]` subtrees and their top-layer
panels. A one-shot motion fills both ways (`both`), so it lands on its end pose. A looping motion has
no fill mode (`none`): after its one instant pass it rests at the element's own pose, not on its last
keyframe (the progress segment at the track's start, a typing dot on its line, a skeleton at full
opacity). On iOS, Reduce Motion (`accessibilityReduceMotion`) means a motion jumps to its end pose with
no animation and a loop does not run. If the setting changes during playback, a closing
view holds its final pose until removal. Loops return to rest and resume when motion is enabled.

## The contract

- **Named motions** (`tokens.motion`): `fadeIn`, `scrimIn`, `tooltipIn`, `riseIn`, `scaleIn`,
  `slideUpIn`, `toastIn`, `toastOut`, `messageIn`, `suggestionsIn`, `stepIn`, `reactionIn`,
  `reactionPop`, `countUp`, `countDown`, `skeletonIn`, `skeletonPulse`, `fieldErrorIn`, `progressSweep`,
  `bounce`, `spinnerPulse`. Each names keyframes
  (`tokens.keyframes`, poses of opacity, translate, scale), a duration and a curve from the tokens, and
  optionally a delay and `repeat: "forever"`. Nothing else may move: a new motion is a contract change.
- **Uses** (`recipe.motion`): a trigger (`enter`, `exit`, `countUp`, `countDown`, `pop`, `loop`), the
  motion, the part it plays on (or the panel's `::backdrop`), and a `regular` size-class override.
  `stagger` (seconds) delays each sibling one step after the last; with `staggerAhead` the last starts
  at once and the earlier ones run ahead by those steps (the typing dots, `motion-stagger`).
- **Transitions**: a declaration's `transition` (a duration) with `transitionEase` (a curve, `out` by
  default) for hover and press. A highlight the arrow keys move (a menu entry, a select option, a
  table row, the composer's suggestion) has none: it moves at once. A renderer's own transitions use
  the same tokens: the switch's thumb (`normal`, `out`), the sidebar's collapse (`splitView`'s width,
  `normal`, `out`), a toast's place in the stack (`normal`, `out`).
- **Press**: a button scales to 0.98 at once (no duration while it is pressed) and eases back on
  release (`fast`, `out`); the composer's send, a smaller target, to 0.96. Renderer CSS
  (`controls/styles.ts`, `controls/composer-styles.ts`); a disabled or loading button does not.
- **Web**: a renderer marks the element with `data-motion="<trigger>"` (`src/web/motion.ts`); the CSS
  plays it. An exit keeps the panel shown until its animation ends; a count change re-keys its number.
  The keyframes move `translate` and `scale`, never `transform`, so a renderer places an animated
  element with `transform` and the two compose: the action bar's centring, the composer's suggestions
  over the field, a toast's offset in the stack. The toast's and the tooltip's own keyframes (the
  drop from the top, the drop under a trigger) move `translate` for the same reason.
- **Tooltip**: the first waits 600ms; for 300ms after one hides the document is warm, and the next
  shows at once with no entrance.
- **iOS**: `TesseraTheme.Motion` carries the same keyframes, durations, curves and uses;
  `HazelUI/Sources/HazelUI/Motion/` plays them (SwiftUI views on a paused-at-rest `TimelineView`, the
  message list and typing dots on Core Animation). System presentations (menus, context menus,
  presented popovers, sheets, dialogs and the emoji picker sheet) keep the system's own transitions;
  the recipe's motions play where HazelUI draws the panel itself (in place, toasts). An exiting toast's
  node is held (`Tree.hold`) until `toastOut` ends.

| Primitive                  | enter                                                                          | exit       | other                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------ | ---------- | ---------------------------------------------------------------------------------------- |
| menu, popover, emojiPicker | `fadeIn` (panel)                                                               |            |                                                                                          |
| contextMenu                | `fadeIn` (panel)                                                               |            |                                                                                          |
| tooltip                    | `tooltipIn` (bubble); mirrored when flipped under the trigger; none while warm |            |                                                                                          |
| dialog                     | `riseIn`, `scaleIn` at regular; `scrimIn` (backdrop)                           |            |                                                                                          |
| sheet                      | `slideUpIn`, `scaleIn` at regular; `scrimIn` (backdrop)                        |            |                                                                                          |
| toast                      | `toastIn` (panel)                                                              | `toastOut` | its place in the stack glides (`transform`, renderer)                                    |
| stack                      | `stepIn` (`entering`: a flow's step, once)                                     |            |                                                                                          |
| message                    | `messageIn` (row, `entering`)                                                  |            | reactions: `reactionIn`, `reactionPop`, counts                                           |
| reactionBar                | `reactionIn` (new pill)                                                        |            | `reactionPop` (emoji), `countUp`/`countDown`                                             |
| item                       |                                                                                |            | badge `countUp`/`countDown`; a hover slide on the motion tokens (renderer)               |
| list                       | `skeletonIn` (skeleton)                                                        |            | `skeletonPulse` loop (skeleton shapes); `spinnerPulse` loop (edge spinner, stagger 0.2s) |
| textField, textArea        | `fieldErrorIn` (error)                                                         |            |                                                                                          |
| composer                   | `suggestionsIn` (suggestions)                                                  |            | send press scale 0.96 (renderer)                                                         |
| button                     |                                                                                |            | press scale 0.98 (renderer)                                                              |
| progress                   |                                                                                |            | `progressSweep` loop (fill, indeterminate)                                               |
| typingIndicator            |                                                                                |            | `bounce` loop (dots, stagger 0.15s ahead)                                                |
