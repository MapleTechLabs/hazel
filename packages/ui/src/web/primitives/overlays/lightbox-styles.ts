/**
 * `ts:lightbox`'s renderer-owned CSS (`rendererFeatures`): the full-screen placement, the
 * native scroll-snap track, the pull and zoom states, the step buttons' breakpoints, the morph's states
 * and the in-place specimen. Spacing, type and the menu are the recipe's (`lightbox.ts`).
 */

// The morph runs on the stage's show and hide (`lightbox-morph.ts`, its timings the motion tokens
// `duration.morph` and `easing.morph`); these rules hold its states.
const morph = `
/* Transparent until the entrance takes over, so the frame before it never shows the viewer open. */
[data-ts=lightbox]:not([data-specimen]) > [data-ts-part="stage"][data-open]:not([data-shown]) { opacity: 0; }
/* The image on the page that the viewer shows: the picture is never on screen twice. */
[data-ts-lightbox-hidden] { visibility: hidden; }
/* The copy of the image that flies back into the page on close. */
[data-ts=lightbox] [data-ts-part="flight"] { display: block; object-fit: cover; user-select: none; }
`

const layout = `
[data-ts=lightbox] [hidden] { display: none !important; }
[data-ts=lightbox] > [data-ts-part="stage"] {
	inset: 0;
	width: 100%;
	height: 100%;
	overflow: hidden;
	isolation: isolate;
	--ts-lightbox-inset-top: calc(4.75rem + env(safe-area-inset-top, 0px));
	--ts-lightbox-inset-bottom: calc(1.5rem + env(safe-area-inset-bottom, 0px));
	--ts-lightbox-inset-inline: 0.75rem;
}
[data-ts=lightbox] > dialog[data-ts-part="stage"]::backdrop { background: transparent; }
[data-ts=lightbox] > [data-ts-part="stage"][data-many] {
	--ts-lightbox-inset-bottom: calc(7rem + env(safe-area-inset-bottom, 0px));
}
@media (width >= 48rem) {
	[data-ts=lightbox] > [data-ts-part="stage"] {
		--ts-lightbox-inset-bottom: calc(2.5rem + env(safe-area-inset-bottom, 0px));
		--ts-lightbox-inset-inline: 2.5rem;
	}
	[data-ts=lightbox] > [data-ts-part="stage"][data-many] {
		--ts-lightbox-inset-bottom: calc(7rem + env(safe-area-inset-bottom, 0px));
		--ts-lightbox-inset-inline: 5.5rem;
	}
}
[data-ts=lightbox] [data-ts-part="backdrop"] {
	position: absolute;
	inset: 0;
	/* Thinned by a pull, then back on the snap's own clock. */
	opacity: calc(1 - var(--ts-lightbox-pull-progress, 0) * 0.6);
	transition: opacity var(--ts-lightbox-pull-snap-duration, 0s) var(--ts-lightbox-pull-snap-easing, linear);
}
[data-ts=lightbox] [data-ts-part="stage"][data-pulling] [data-ts-part="backdrop"] { transition: none; }
[data-ts=lightbox] [data-ts-part="viewport"] {
	position: absolute;
	inset: 0;
	overflow: hidden;
	outline: none;
	overscroll-behavior: contain;
	user-select: none;
	-webkit-user-select: none;
	touch-action: pan-x;
}
/* The carousel is a native scroller: swiping, momentum and snapping are the browser's. */
[data-ts=lightbox] [data-ts-part="slides"] {
	position: relative;
	display: flex;
	width: 100%;
	height: 100%;
	overflow-x: auto;
	overflow-y: hidden;
	overscroll-behavior-x: contain;
	scroll-snap-type: x mandatory;
	scroll-behavior: auto;
	scrollbar-width: none;
	overflow-anchor: none;
	touch-action: pan-x;
}
[data-ts=lightbox] [data-ts-part="slides"]::-webkit-scrollbar { display: none; }
[data-ts=lightbox] [data-ts-part="slide"] {
	position: relative;
	box-sizing: border-box;
	display: flex;
	flex: 0 0 100%;
	flex-direction: column;
	align-items: center;
	min-width: 100%;
	height: 100%;
	padding: var(--ts-lightbox-inset-top) var(--ts-lightbox-inset-inline) var(--ts-lightbox-inset-bottom);
	scroll-snap-align: center;
	scroll-snap-stop: always;
}
[data-ts=lightbox] [data-ts-part="zoom"] {
	display: flex;
	flex: 1;
	align-items: center;
	justify-content: center;
	width: 100%;
	min-height: 0;
	transform-origin: center center;
	touch-action: pan-x;
}
[data-ts=lightbox] [data-ts-part="slide"][data-active] [data-ts-part="zoom"] { will-change: transform; }
[data-ts=lightbox] [data-ts-part="media"] {
	display: block;
	width: auto;
	height: auto;
	min-width: 0;
	max-width: 100%;
	max-height: 100%;
	object-fit: contain;
	user-select: none;
	-webkit-user-drag: none;
}
[data-ts=lightbox] img[data-ts-part="media"] { cursor: zoom-in; }
[data-ts=lightbox] [data-ts-part="stage"][data-zoomed] img[data-ts-part="media"] { cursor: grab; }
[data-ts=lightbox] [data-ts-part="stage"][data-zoomed] img[data-ts-part="media"]:active { cursor: grabbing; }
[data-ts=lightbox] [data-ts-part="live"] {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}
[data-ts=lightbox] [data-ts-part="counter"] {
	position: absolute;
	top: var(--ts-space-5);
	left: 50%;
	translate: -50% 0;
}
[data-ts=lightbox] [data-ts-part="toolbar"] {
	position: absolute;
	top: var(--ts-space-5);
	right: var(--ts-space-5);
	border-style: solid;
}
@media (width < 48rem) {
	[data-ts=lightbox] [data-ts-part="counter"] {
		top: calc(env(safe-area-inset-top, 0px) + 4rem);
		right: var(--ts-space-3);
		left: auto;
		translate: none;
	}
	[data-ts=lightbox] [data-ts-part="toolbar"] {
		top: calc(env(safe-area-inset-top, 0px) + 0.75rem);
		right: var(--ts-space-3);
	}
}
[data-ts=lightbox] :is([data-ts-part="tool"], [data-ts-part="step"], [data-ts-part="thumb"]) {
	margin: 0;
	border: 0;
	font: inherit;
	cursor: pointer;
	outline: none;
	-webkit-tap-highlight-color: transparent;
}
[data-ts=lightbox] [data-ts-part="tool"] { background: transparent; color: inherit; }
[data-ts=lightbox] [data-ts-part="tool"]:active:not([aria-disabled="true"]) { background: var(--ts-color-lightbox-press); }
@media (hover: hover) {
	[data-ts=lightbox] [data-ts-part="tool"]:hover:not([aria-disabled="true"]) { background: var(--ts-color-lightbox-press); }
}
/* The stage is black in both themes, where the light theme's \`ring\` is too dark to see. */
[data-ts=lightbox] :is([data-ts-part="tool"], [data-ts-part="step"]):focus-visible {
	outline: 2px solid var(--ts-color-lightbox-ring);
	outline-offset: 1px;
}
[data-ts=lightbox] [data-ts-part="tool"][aria-disabled="true"] { opacity: 0.4; cursor: default; }
[data-ts=lightbox] :is([data-ts-part="toolIcon"], [data-ts-part="stepIcon"], [data-ts-part="thumbIcon"]) > svg {
	display: block;
	width: 100%;
	height: 100%;
}
[data-ts=lightbox] [data-ts-part="step"] {
	position: absolute;
	top: 50%;
	translate: 0 -50%;
	color: inherit;
	transition: opacity var(--ts-duration-fast) var(--ts-easing-out), background-color var(--ts-duration-fast) var(--ts-easing-out);
}
[data-ts=lightbox] [data-ts-part="step"]:hover { background: var(--ts-color-lightbox-chrome-hover); }
[data-ts=lightbox] [data-ts-part="step"][data-side="previous"] { left: var(--ts-space-4); }
[data-ts=lightbox] [data-ts-part="step"][data-side="next"] { right: var(--ts-space-4); }
[data-ts=lightbox] [data-ts-part="step"][aria-disabled="true"] { opacity: 0.4; cursor: default; }
/* A finger swipes; the step buttons are for a pointer. */
@media (hover: none), (width < 48rem) {
	[data-ts=lightbox] > [data-ts-part="stage"] > [data-ts-part="step"] { display: none; }
}
[data-ts=lightbox] [data-ts-part="strip"] {
	position: absolute;
	right: 0;
	bottom: var(--ts-space-5);
	left: 0;
	display: flex;
	justify-content: center;
	padding-inline: var(--ts-space-8);
	pointer-events: none;
}
@media (width < 48rem) {
	[data-ts=lightbox] [data-ts-part="strip"] {
		bottom: calc(env(safe-area-inset-bottom, 0px) + 1rem);
		padding-inline: var(--ts-space-3);
	}
}
[data-ts=lightbox] [data-ts-part="thumbs"] {
	max-width: 42rem;
	pointer-events: auto;
	scrollbar-width: none;
	overscroll-behavior-x: contain;
}
[data-ts=lightbox] [data-ts-part="thumbs"]::-webkit-scrollbar { display: none; }
/* The ring is drawn inside the thumbnail, so the strip's overflow never clips it. */
[data-ts=lightbox] [data-ts-part="thumb"] {
	position: relative;
	flex: 0 0 5rem;
	padding: 0;
	overflow: hidden;
	background: transparent;
	opacity: 0.5;
	user-select: none;
	transition: opacity var(--ts-duration-fast) var(--ts-easing-out);
}
[data-ts=lightbox] [data-ts-part="thumb"]:hover { opacity: 0.8; }
[data-ts=lightbox] [data-ts-part="thumb"][aria-current="true"] { opacity: 1; }
[data-ts=lightbox] [data-ts-part="thumb"]::after {
	content: "";
	position: absolute;
	inset: 0;
	border-radius: inherit;
	pointer-events: none;
}
[data-ts=lightbox] [data-ts-part="thumb"][aria-current="true"]::after { box-shadow: inset 0 0 0 2px var(--ts-color-lightbox-fg); }
[data-ts=lightbox] [data-ts-part="thumb"]:focus-visible::after { box-shadow: inset 0 0 0 2px var(--ts-color-lightbox-ring); }
[data-ts=lightbox] [data-ts-part="thumbMedia"] {
	display: block;
	width: 5rem;
	height: 4rem;
	object-fit: cover;
	user-select: none;
	-webkit-user-drag: none;
	pointer-events: none;
}
[data-ts=lightbox] [data-ts-part="thumbIcon"] {
	position: absolute;
	inset: 0;
	margin: auto;
	filter: drop-shadow(0 1px 0 oklch(0 0 0 / 0.25));
}
[data-ts=lightbox] [data-ts-part="file"] { color: inherit; }
/* Today's author block (\`absolute top-5 left-5\`, below the bar on a phone). */
[data-ts=lightbox] [data-ts-part="author"] {
	position: absolute;
	top: var(--ts-space-5);
	left: var(--ts-space-5);
}
@media (width < 48rem) {
	[data-ts=lightbox] [data-ts-part="author"] {
		top: calc(env(safe-area-inset-top, 0px) + 4rem);
		left: var(--ts-space-3);
	}
}
[data-ts=lightbox] [data-ts-part="authorAvatar"] { position: relative; overflow: hidden; corner-shape: squircle; }
[data-ts=lightbox] [data-ts-part="authorAvatar"][data-seeded] { container-type: size; overflow: visible; }
[data-ts=lightbox] [data-ts-part="authorImage"] { width: 100%; height: 100%; object-fit: cover; }
[data-ts=lightbox] [data-ts-part="authorAvatar"] > [data-ts-part="dither"] { corner-shape: squircle; }
[data-ts=lightbox] [data-ts-part="authorInitial"] {
	position: relative;
	display: flex;
	height: 100%;
	align-items: center;
	justify-content: center;
	color: var(--ts-color-lightbox-fg);
	font-weight: var(--ts-weight-semibold);
	font-size: 46cqw;
	line-height: 1;
}
/* The caption under the image (\`mt-3 max-h-[12vh] max-w-xl overflow-y-auto\`); a long one scrolls. */
[data-ts=lightbox] [data-ts-part="caption"] {
	flex-shrink: 0;
	max-width: 36rem;
	max-height: 12vh;
	margin-top: var(--ts-space-3);
	overflow-y: auto;
}
[data-ts=lightbox] [data-ts-part="captionTitle"], [data-ts=lightbox] [data-ts-part="captionDescription"] { margin: 0; }
[data-ts=lightbox] [data-ts-part="captionDescription"] { margin-top: var(--ts-space-0-5); }
[data-ts=lightbox] [data-ts-part="menu"] { display: contents; color: var(--ts-color-fg); }
/* The recipe gives the menu's panel a display; closed, it stays hidden. */
[data-ts=lightbox] > [data-ts-part="stage"] > [data-ts-part="menu"] > [data-ts-part="panel"]:not([data-open]) { display: none; }
/* Everything but the image steps back while it is pulled away, and what a zoomed image would run
   under steps back while it is zoomed. */
[data-ts=lightbox] [data-chrome] {
	transition: opacity var(--ts-duration-normal) ease, visibility 0s linear 0s;
}
[data-ts=lightbox] [data-ts-part="stage"]:is([data-pulling], [data-pull-dismissing]) [data-chrome],
[data-ts=lightbox] [data-ts-part="stage"][data-zoomed] :is([data-ts-part="step"], [data-ts-part="strip"]) {
	visibility: hidden;
	opacity: 0;
	transition: opacity var(--ts-duration-normal) ease, visibility 0s linear var(--ts-duration-normal);
}
[data-ts=lightbox][data-specimen] > [data-ts-part="stage"][data-open] {
	position: relative;
	display: block;
	width: 100%;
	height: 32rem;
}
`

const installed = new WeakSet<Document>()

/** Adds the lightbox CSS to `document` once (the island's document or the gallery's). */
export const installLightboxStyles = (document: Document) => {
	if (installed.has(document)) return
	installed.add(document)
	const style = document.createElement("style")
	style.dataset.tsLightbox = ""
	style.textContent = layout + morph
	;(document.head ?? document.documentElement).append(style)
}
