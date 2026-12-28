/**
 * How an overlay's panel reaches the screen on the web. A modal panel is a native `<dialog>`
 * shown with `showModal()`; every other panel is a `popover="manual"` element. Both live in the
 * browser's top layer, above any portaled overlay, in open order, so an overlay opened from inside a
 * dialog stays above it and interactive. Inside a gallery frame (`data-case`, `data-ts-specimen`) a
 * panel draws in place instead, so a case shows its overlay.
 */

/** Above the app's overlays (`OVERLAY_Z_INDEX` in `ui/aria/overlay.ts`), where there is no top layer. */
export const OVERLAY_Z = 100001

/** Where an overlay draws in place: a conformance case or a gallery specimen. */
export const isSpecimen = (node: Element): boolean => node.closest("[data-ts-specimen], [data-case]") !== null

/**
 * Runs `present` once `node` is in the document: props arrive before a node is inserted, and
 * `showModal()` needs a connected node. Calls made before the first run collapse into one.
 */
export const whenConnected = (node: Node): ((present: () => void) => void) => {
	let pending: (() => void) | undefined
	let tries = 0
	const window = node.ownerDocument?.defaultView
	const attempt = () => {
		if (pending === undefined) return
		if (!node.isConnected) {
			tries += 1
			if (tries < 30 && window !== null && window !== undefined) window.requestAnimationFrame(attempt)
			else pending = undefined
			return
		}
		const run = pending
		pending = undefined
		tries = 0
		run()
	}
	return (present) => {
		const scheduled = pending !== undefined
		pending = present
		if (!scheduled) queueMicrotask(attempt)
	}
}

type Popoverable = HTMLElement & { showPopover?: () => void; hidePopover?: () => void }

/** Shows `panel` in the top layer (or, specimen, in place). */
export const showPanel = (
	panel: HTMLElement,
	options: { readonly modal: boolean; readonly inPlace: boolean },
) => {
	panel.dataset.open = ""
	if (options.inPlace) {
		if (panel instanceof HTMLDialogElement) panel.setAttribute("open", "")
		return
	}
	// Outside the document, or without a top layer (happy-dom), a panel shows by `data-open` and z-index.
	if (panel instanceof HTMLDialogElement) {
		if (panel.open) return
		if (options.modal && panel.isConnected && typeof panel.showModal === "function") panel.showModal()
		else panel.setAttribute("open", "")
		return
	}
	const popover = panel as Popoverable
	if (panel.isConnected && typeof popover.showPopover === "function" && !panel.matches(":popover-open"))
		popover.showPopover()
}

export const hidePanel = (panel: HTMLElement) => {
	delete panel.dataset.open
	if (panel instanceof HTMLDialogElement) {
		if (panel.open) panel.close()
		panel.removeAttribute("open")
		return
	}
	const popover = panel as Popoverable
	if (typeof popover.hidePopover === "function" && panel.matches(":popover-open")) popover.hidePopover()
}

/** A non-modal panel: `popover="manual"`, so only the layer stack dismisses it. */
export const makePopoverPanel = (panel: HTMLElement) => {
	panel.setAttribute("popover", "manual")
	panel.dataset.tsLayer = ""
	return panel
}

/** A toast that draws its description under its title. */
const describedToast =
	'[data-ts=toast] > [data-ts-part="panel"]:has(> [data-ts-part="body"] > [data-ts-part="description"]:not([hidden]))'

/** A dialog's own content parent, not a `content` part of something inside it (a banner, a composer). */
const dialogContent = '[data-ts=dialog] > [data-ts-part="panel"] > [data-ts-part="content"]'

// Renderer-owned CSS (`rendererFeatures`): the top layer's reset, placement, the scrim, highlight and
// focus rings, and the in-place specimen layout. Looks (colour, type, radius, padding) and motion
// (`recipe.motion`, played by `motion.ts`) are the recipes'.
const css = `
:where([data-ts-layer]) {
	position: fixed;
	inset: auto;
	margin: 0;
	padding: 0;
	border: 0;
	max-width: none;
	max-height: none;
	overflow: visible;
	background: transparent;
	color: inherit;
	font: inherit;
	z-index: ${OVERLAY_Z};
}
[data-ts-layer][data-ts-layer]:not([data-open]) { display: none; }
dialog[data-ts-layer]::backdrop { background: var(--ts-color-scrim); }
[data-ts-layer][data-scroll] { overflow: auto; overscroll-behavior: contain; }
[data-ts-part="item"] { cursor: default; outline: none; user-select: none; }
[data-ts-part="item"][data-highlighted] { background: var(--ts-color-wash-strong); }
[data-ts-part="item"][aria-disabled="true"] { opacity: 0.5; }
[data-ts-part="item"][data-destructive] { color: var(--ts-color-danger-subtle-fg); }
[data-ts-part="item"][data-destructive][data-highlighted] { background: var(--ts-color-danger-subtle); }
/* A row action's key hint (\`p5-row-actions\`) sits at the entry's end; a touch screen has no keys to hint. */
[data-ts-part="item"] > [data-ts-part="itemShortcut"] { margin-inline-start: auto; padding-inline-start: var(--ts-space-4); font-family: inherit; }
@media (pointer: coarse) { [data-ts-part="item"] > [data-ts-part="itemShortcut"] { display: none; } }
/* A destructive entry's icon takes its ink: the recipe's own icon rule, with the state on it. */
:is([data-ts=menu], [data-ts=contextMenu]) > [data-ts-part="panel"] > [data-ts-part="group"] > [data-ts-part="item"][data-destructive] > [data-ts-part="itemIcon"],
[data-ts=lightbox] > [data-ts-part="stage"] > [data-ts-part="menu"] > [data-ts-part="panel"] > [data-ts-part="group"] > [data-ts-part="item"][data-destructive] > [data-ts-part="itemIcon"] {
	color: currentColor;
}
[data-ts-part="close"] { cursor: pointer; }
@media (hover: hover) {
	[data-ts-part="close"]:hover { background: var(--ts-color-wash-strong); }
	[data-ts=dialog] > [data-ts-part="panel"] > [data-ts-part="close"]:hover,
	[data-ts=sheet] > [data-ts-part="panel"] > [data-ts-part="header"] > [data-ts-part="close"]:hover,
	[data-ts=toast] > [data-ts-part="panel"] > [data-ts-part="close"]:hover { color: var(--ts-color-fg); }
}
/* A finger gets 44px around a close button, whatever size it draws at. */
@media (pointer: coarse) {
	:where([data-ts-part="close"]) { position: relative; }
	[data-ts-part="close"]::after {
		content: "";
		position: absolute;
		top: 50%;
		left: 50%;
		width: 2.75rem;
		height: 2.75rem;
		translate: -50% -50%;
	}
}
:is([data-ts=menu], [data-ts=contextMenu], [data-ts=sheet], [data-ts=toast]) [data-ts-part] > svg {
	display: block;
	width: 100%;
	height: 100%;
}
/* The GIF picker is a web extension, not a recipe: it fades in as a popover does (\`fadeIn\`). */
[data-ts=ext] [data-ts-part="gifPanel"][data-motion~="enter"] {
	animation: ts-fade var(--ts-duration-fast) var(--ts-easing-out) 0s 1 both;
}
[data-ts-part="emoji"]:focus-visible,
[data-ts-part="close"]:focus-visible,
[data-ts-part="button"]:focus-visible,
[data-ts-part="search"]:focus-visible {
	outline: 2px solid var(--ts-color-ring);
	outline-offset: 1px;
}
/* The kit's modal layout: a bottom card on phones; from \`sm\` a column a quarter of the way down
   (\`grid-rows-[1fr_auto_3fr]\`, \`md:p-4\`), so its top is 25% of the room less a quarter of its height.
   \`--ts-modal-pad\` and \`--ts-modal-foot\` restate the recipe's padding for the scrolling body below;
   on a phone the foot clears the home indicator. */
[data-ts=dialog] > [data-ts-part="panel"] {
	--ts-modal-pad: var(--ts-space-6);
	--ts-modal-foot: max(var(--ts-modal-pad), env(safe-area-inset-bottom, 0px));
	inset: auto 0 0 0;
	width: 100%;
	max-height: calc(100dvh - var(--ts-space-4));
	overflow: hidden;
	border-bottom-left-radius: 0;
	border-bottom-right-radius: 0;
}
@media (width >= 48rem) {
	[data-ts=dialog] > [data-ts-part="panel"] {
		--ts-dialog-pad: 0px;
		--ts-modal-pad: var(--ts-space-8);
		--ts-modal-foot: var(--ts-modal-pad);
		inset: calc(25dvh + var(--ts-dialog-pad) / 2) 0 auto 0;
		margin: 0 auto;
		transform: translateY(-25%);
		width: min(100% - 2 * var(--ts-dialog-pad), 28rem);
		max-height: calc(100dvh - var(--ts-space-8));
		border-radius: var(--ts-radius-xl);
	}
	[data-ts=dialog][data-size="large"] > [data-ts-part="panel"] { width: min(100% - 2 * var(--ts-dialog-pad), 32rem); }
	[data-ts=dialog][data-size="fullscreen"] > [data-ts-part="panel"] {
		inset: var(--ts-dialog-pad);
		transform: none;
		width: auto;
		max-height: none;
		border-radius: var(--ts-radius-md);
	}
}
@media (width >= 48rem) {
	[data-ts=dialog] > [data-ts-part="panel"] { --ts-dialog-pad: var(--ts-space-4); }
	[data-ts=dialog][data-size="fullscreen"] > [data-ts-part="panel"] { --ts-dialog-pad: var(--ts-space-3); }
}
[data-ts=dialog] [data-ts-part="close"] {
	position: absolute;
	top: var(--ts-space-1);
	right: var(--ts-space-1);
	appearance: none;
	border: 0;
	background: transparent;
	padding: 0;
}
@media (width >= 48rem) { [data-ts=dialog] [data-ts-part="close"] { top: var(--ts-space-2); right: var(--ts-space-2); } }
[data-ts=dialog] [data-ts-part="close"] > svg { display: block; width: 1rem; height: 1rem; }
[data-ts=dialog] [data-ts-part="icon"] > svg { display: block; width: 1.25rem; height: 1.25rem; }
[data-ts=dialog][data-icon-tone="danger"] [data-ts-part="icon"] > svg { width: 1.5rem; height: 1.5rem; }
[data-ts=dialog] [data-ts-part="heading"] { min-width: 0; }
[data-ts=sheet] > [data-ts-part="panel"] {
	--ts-modal-pad: var(--ts-space-4);
	--ts-modal-foot: max(var(--ts-modal-pad), env(safe-area-inset-bottom, 0px));
	inset: auto 0 0 0;
	width: 100%;
	max-height: 90%;
	overflow: hidden;
}
/* A bottom sheet meets the screen's edge as a dialog and the palette do: square, with no hairline there. */
@media (width < 48rem) {
	[data-ts=sheet]:not([data-style="card"]) > [data-ts-part="panel"] {
		border-width: 1px 0 0;
		border-bottom-left-radius: 0;
		border-bottom-right-radius: 0;
	}
}
@media (width >= 48rem) {
	[data-ts=sheet] > [data-ts-part="panel"] {
		--ts-modal-pad: var(--ts-space-6);
		--ts-modal-foot: var(--ts-modal-pad);
		inset: 0;
		margin: auto;
		width: min(100% - 2 * var(--ts-space-8), 34rem);
		max-height: 80%;
	}
	/* \`width\`: a short form, or a command surface with columns. */
	[data-ts=sheet][data-width="narrow"] > [data-ts-part="panel"] { width: min(100% - 2 * var(--ts-space-8), 32.5rem); }
	[data-ts=sheet][data-width="wide"] > [data-ts-part="panel"] { width: min(100% - 2 * var(--ts-space-8), 40rem); }
	/* \`placement\` \`top\`: a fifth of the way down, so the results grow downwards under a still field. */
	[data-ts=sheet][data-placement="top"] > [data-ts-part="panel"] {
		margin: 20dvh auto auto;
		max-height: min(80dvh - var(--ts-space-6), 32.5rem);
	}
}
/* \`chrome\` \`none\`: the panel holds the content alone, edge to edge; the screen draws its own first row. */
[data-ts=sheet][data-chrome="none"] > [data-ts-part="panel"] > [data-ts-part="header"] { display: none; }
[data-ts=sheet][data-chrome="none"] > [data-ts-part="panel"] { --ts-modal-foot: 0px; }
[data-ts=sheet] [data-ts-part="close"] { appearance: none; border: 0; background: transparent; padding: 0; }
[data-ts=sheet] [data-ts-part="close"] > svg { width: 1rem; height: 1rem; }
/* \`card\`: today's floating sheet (\`inset-x-2\`, \`bottom-[max(0.5rem,env(safe-area-inset-bottom))]\`,
   \`max-h-[85dvh]\`), its close button at \`top-2.5 right-2.5\`, its title for assistive tech only. */
[data-ts=sheet][data-style="card"] > [data-ts-part="panel"] {
	--ts-modal-pad: var(--ts-space-4);
	--ts-modal-foot: var(--ts-modal-pad);
	inset: auto var(--ts-space-2) max(var(--ts-space-2), env(safe-area-inset-bottom)) var(--ts-space-2);
	width: auto;
	max-height: 85dvh;
}
[data-ts=sheet][data-style="card"] [data-ts-part="close"] { position: absolute; top: var(--ts-space-2-5); right: var(--ts-space-2-5); }
[data-ts=sheet][data-style="card"] [data-ts-part="title"] {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}
/* A long body scrolls under the title and the close button, which stay: the content is the scroller.
   It reaches the panel's sides and foot (and a focus ring's width up), so a ring at its edge is never
   clipped and a short dialog keeps its size. */
:is([data-ts=dialog], [data-ts=sheet]) > dialog[data-ts-part="panel"] { padding-bottom: var(--ts-modal-foot); }
:is([data-ts=dialog], [data-ts=sheet]) > [data-ts-part="panel"] > [data-ts-part="content"] {
	min-height: 0;
	margin: calc(-1 * var(--ts-space-1)) calc(-1 * var(--ts-modal-pad)) calc(-1 * var(--ts-modal-foot));
	padding: var(--ts-space-1) var(--ts-modal-pad) var(--ts-modal-foot);
	overflow-y: auto;
	overscroll-behavior: contain;
}
[data-ts=sheet] > [data-ts-part="panel"] > [data-ts-part="content"] { display: flex; flex-direction: column; }
/* The footer (\`dialogFooterBase\`): stacked, primary first, on phones; from \`sm\` one row, the
   secondary actions at the start and the actions at the end. It holds the scroller's foot while the
   body scrolls under it, on the panel's colour down to the panel's edge: a sticky inset is measured
   inside the scroller's padding, which is the foot already, and the shadow paints that strip. These
   are the dialog's own content and slots: a banner's \`content\` and \`actions\` inside it are not. */
${dialogContent} { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: var(--ts-space-3); }
${dialogContent} > * { grid-column: 1 / -1; min-width: 0; }
${dialogContent} > :is([data-ts-slot="actions"], [data-ts-slot="secondaryActions"]) {
	order: 1;
	display: flex;
	flex-direction: column-reverse;
	position: sticky;
	bottom: 0;
	z-index: 1;
	background: var(--ts-color-overlay);
	box-shadow: 0 var(--ts-modal-foot) 0 var(--ts-color-overlay);
}
${dialogContent} > [data-ts-slot="secondaryActions"] { order: 2; }
/* Two stacked footers cannot both hold the foot: on a phone they scroll with the body. */
@media (width < 48rem) {
	${dialogContent}:has(> [data-ts-slot="secondaryActions"]) > :is([data-ts-slot="actions"], [data-ts-slot="secondaryActions"]) {
		position: static;
		box-shadow: none;
	}
}
@media (width >= 48rem) {
	${dialogContent} > :is([data-ts-slot="actions"], [data-ts-slot="secondaryActions"]) {
		flex-direction: row;
		flex-wrap: wrap;
		align-items: center;
	}
	${dialogContent} > [data-ts-slot="secondaryActions"] { order: 1; grid-column: 1; }
	/* Out over the column gap, so the body does not show between the two. */
	${dialogContent} > [data-ts-slot="actions"] {
		order: 2;
		grid-column: 2;
		justify-content: flex-end;
		margin-left: calc(-1 * var(--ts-space-3));
		padding-left: var(--ts-space-3);
	}
	${dialogContent}:not(:has(> [data-ts-slot="secondaryActions"])) > [data-ts-slot="actions"] {
		grid-column: 1 / -1;
		margin-left: 0;
		padding-left: 0;
	}
}
[data-ts=popover] > [data-ts-part="panel"]:not([data-open]) { display: contents; }
[data-ts=popover] > [data-ts-part="panel"]:not([data-open]) > :not([data-ts-slot="anchor"]) { display: none; }
[data-ts=popover] > [data-ts-part="placeholder"] { display: inline-block; vertical-align: middle; }
[data-ts=popover] [data-ts-slot="anchor"][data-pinned] { position: fixed; display: block; }
[data-ts=popover] > [data-ts-part="panel"][data-open] { max-width: min(100vw - 2 * var(--ts-space-3), 24rem); }
[data-ts=popover][data-width=regular] > [data-ts-part="panel"][data-open] { width: min(100vw - 2 * var(--ts-space-3), 20rem); }
/* A press popover taller than the window (settings on a phone) scrolls inside the placement's own
   margins; the pinned anchor is fixed, so it stays where it is. A hover card is never that tall. */
[data-ts=popover]:not([data-hover]) > [data-ts-part="panel"][data-open] {
	max-height: calc(100dvh - 2 * var(--ts-space-3)); overflow-y: auto; overscroll-behavior: contain;
}
/* A toast's place in the stack is a \`transform\`, so it glides when the stack changes; its enter and
   exit move \`translate\`, and the two compose. */
[data-ts=toast] > [data-ts-part="panel"] {
	inset: auto var(--ts-space-4) var(--ts-space-4) var(--ts-space-4);
	display: flex;
	align-items: center;
	transform: translateY(calc(-1 * var(--ts-toast-offset, 0px)));
	transition: transform var(--ts-duration-normal) var(--ts-easing-out);
}
@media (width >= 48rem) {
	[data-ts=toast] > [data-ts-part="panel"] { left: auto; width: 22rem; }
}
/* A phone's toast drops from the top, under the status bar: the bottom holds the tab bar, the
   composer and a sheet's buttons. Open toasts stack downwards. */
@media (width < 48rem) {
	[data-ts=toast] > [data-ts-part="panel"] {
		inset: calc(env(safe-area-inset-top) + var(--ts-space-2)) var(--ts-space-4) auto;
		transform: translateY(var(--ts-toast-offset, 0px));
	}
	[data-ts=toast] > [data-ts-part="panel"][data-motion~="enter"] { animation-name: ts-toast-drop; }
	[data-ts=toast] > [data-ts-part="panel"][data-motion~="exit"] { animation-name: ts-toast-lift; }
}
@keyframes ts-toast-drop { from { opacity: 0; translate: 0 -8px; } }
@keyframes ts-toast-lift { to { opacity: 0; translate: 0 -8px; } }
[data-ts=toast] [data-ts-part="body"] { flex: 1; min-width: 0; }
[data-ts=toast] [data-ts-part="close"] > svg { width: 1rem; height: 1rem; }
/* Over a description the title is the first of two lines: the spinner leads that line, not the gap
   between the two. The action and the close button stay centred on the panel, on one line. */
${describedToast} > [data-ts-part="spinner"] {
	align-self: flex-start;
	margin-top: calc((var(--ts-text-lh-label) - var(--ts-space-4)) / 2);
}
[data-ts=tooltip], [data-ts=tooltip] > [data-ts-part="content"] { display: contents; }
/* A long label wraps; the width does not depend on where the bubble sits before it is placed. */
[data-ts=tooltip] > [data-ts-part="bubble"] {
	pointer-events: none;
	width: max-content;
	max-width: min(20rem, 100vw - 2 * var(--ts-space-3));
}
/* Flipped under its trigger, it drops in from above (the recipe's \`tooltipIn\`, mirrored). */
[data-ts=tooltip] > [data-ts-part="bubble"][data-side="bottom"][data-motion~="enter"] { animation-name: ts-tooltip-drop; }
@keyframes ts-tooltip-drop { from { opacity: 0; translate: 0 -4px; } }
[data-ts=emojiPicker] [data-ts-part="grid"] { min-height: 0; }
[data-ts=menu] > [data-ts-part="panel"], [data-ts=contextMenu] > [data-ts-part="panel"] {
	min-width: 12rem;
	max-height: min(100vh - 2 * var(--ts-space-3), 28rem);
}
/* The built-in trigger: a pointer's cursor, and the outline button's hover look while its menu is open. */
[data-ts=menu] > [data-ts-part="button"] { cursor: pointer; }
[data-ts=menu] > [data-ts-part="button"][aria-expanded="true"] {
	background: var(--ts-color-secondary);
	border-color: var(--ts-color-border-hover);
}
/* A header group (\`p4-menu-header\`, \`menuHeaderBase\`): the name \`px-2.5 pt-2 font-medium\` in full ink, the email under it. */
:is([data-ts=menu], [data-ts=contextMenu]) [data-ts-part="group"][data-header] > [data-ts-part="groupTitle"] {
	padding: var(--ts-space-2) var(--ts-space-2-5) 0; color: var(--ts-color-fg);
	font-size: var(--ts-text-size-body); line-height: var(--ts-text-lh-body);
}
:is([data-ts=menu], [data-ts=contextMenu]) [data-ts-part="group"][data-header] > [data-ts-part="groupSubtitle"] {
	padding-bottom: var(--ts-space-2);
}
[data-ts][data-specimen] [data-ts-layer][data-open] { position: relative; inset: auto; z-index: auto; max-height: none; }
/* A shown panel's display is its recipe's; this only beats the engine's hidden popover. */
:where([data-ts][data-specimen] [data-ts-layer][data-open]) { display: block; }
[data-ts=dialog][data-specimen], [data-ts=sheet][data-specimen] {
	display: grid;
	place-items: center;
	padding: var(--ts-space-6);
	background: var(--ts-color-scrim);
}
[data-ts=sheet][data-specimen] { place-items: end stretch; padding-bottom: 0; }
[data-ts=dialog][data-specimen] > [data-ts-part="panel"] { transform: none; width: min(100%, 28rem); }
[data-ts=dialog][data-specimen][data-size="large"] > [data-ts-part="panel"] { width: min(100%, 32rem); }
[data-ts=popover][data-specimen], [data-ts=menu][data-specimen], [data-ts=contextMenu][data-specimen],
[data-ts=emojiPicker][data-specimen], [data-ts=tooltip][data-specimen] {
	display: inline-flex;
	flex-direction: column;
	align-items: flex-start;
	gap: var(--ts-space-1);
}
[data-ts=toast][data-specimen] { display: block; }
`

const installed = new WeakSet<Document>()

/** Adds the overlay CSS to `document` once (the island's document or the gallery's). */
export const installOverlayStyles = (document: Document) => {
	if (installed.has(document)) return
	installed.add(document)
	const style = document.createElement("style")
	style.dataset.tsOverlays = ""
	style.textContent = css
	;(document.head ?? document.documentElement).append(style)
}
