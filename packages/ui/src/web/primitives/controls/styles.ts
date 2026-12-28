/**
 * What the controls' web renderers own and a recipe cannot say (`rendererFeatures`): focus rings, the
 * press scale, touch hit areas, forced colours, the composer's slot placement (a grid over a `display:
 * contents` content parent) and its growing textarea, and the toggle track and thumb slide. One
 * stylesheet per document, tokens only; recipes style everything else.
 */
const css = `
/* A button's key cap (\`pk0-action-shortcut\`) sits close to the label's end and leaves on phones, as \`max-md:hidden\`. */
[data-ts=button] > [data-ts-part=shortcut] { margin-inline-end: calc(var(--ts-space-0-5) * -1); font-family: inherit; }
@media (width < 48rem) { [data-ts=button] > [data-ts-part=shortcut] { display: none; } }
/* \`compactIconOnly\` (\`p5-adaptive\`): on a phone the icon alone, square at \`iconOnly\`'s size; the label
   stays in the button, out of sight, as its accessible name. From the regular size class a labelled button. */
@media (width < 48rem) {
	[data-ts=button][data-compact-icon-only][data-compact-icon-only] {
		position: relative; width: var(--ts-space-11); height: var(--ts-space-11); min-height: 0; padding: 0; gap: 0;
		flex-shrink: 0;
	}
	[data-ts=button][data-compact-icon-only][data-size=large] { width: var(--ts-space-12); height: var(--ts-space-12); }
	[data-ts=button][data-compact-icon-only][data-size=small] { width: var(--ts-space-10); height: var(--ts-space-10); }
	[data-ts=button][data-compact-icon-only]:is([data-size=xsmall], [data-size=toolbar]) { width: var(--ts-space-8); height: var(--ts-space-8); }
	[data-ts=button][data-compact-icon-only] > [data-ts-part=label] {
		position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
	}
	[data-ts=button][data-compact-icon-only] > :is([data-ts-part=detail], [data-ts-part=trailingIcon], [data-ts-part=shortcut]) { display: none; }
}
:where([data-ts=button], [data-ts=link] > [data-ts-part=control], [data-ts=toggle] > [data-ts-part=control],
	[data-ts=composer] > [data-ts-part=send]):focus-visible {
	outline: 2px solid var(--ts-color-ring);
	outline-offset: 2px;
}
:where([data-ts=composer]) :is(input, textarea):focus-visible {
	outline: 2px solid var(--ts-color-focus-ring);
	outline-offset: 0;
}
/* The contract's press (\`MOTION.md\`): 0.98 at once, eased back on release. The doubled attribute
   lifts the property list over the recipe's own. */
[data-ts=button][data-ts] { transition-property: color, background-color, border-color, box-shadow, opacity, scale; }
[data-ts=button]:active:not(:disabled, [data-disabled], [data-loading]) { scale: 0.98; transition-duration: 0s; }
/* A loading button with no icon draws its spinner over the label, which keeps its room: the width holds. */
[data-ts=button]:has(> [data-ts-spinner][data-over]) { position: relative; }
[data-ts=button]:has(> [data-ts-spinner][data-over]) > [data-ts-spinner][data-over] { position: absolute; inset: 0; margin: auto; }
[data-ts=button]:has(> [data-ts-spinner][data-over]) > :not([data-ts-spinner]) { opacity: 0; }
/* The spinner draws in the label's ink, not the icon's muted one: its ring is already a quarter of it. */
[data-ts=button][data-loading] > [data-ts-part=icon][data-ts-spinner] { color: inherit; }
/* A link's focus ring follows a rounded box, as a button's does. */
[data-ts=link] > [data-ts-part=control] { border-radius: var(--ts-radius-sm); }
/* An inline link is underlined like today's sentence links, with a hairline that is quiet until the
   link is hovered or focused: the sentence's ink is already \`fg\`, so the underline is what answers. */
[data-ts=link][data-tone=inline] > [data-ts-part=control] {
	text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px;
	text-decoration-color: color-mix(in oklab, currentColor 40%, transparent);
	transition-property: color, text-decoration-color;
}
[data-ts=link][data-tone=inline] > [data-ts-part=control]:focus-visible { text-decoration-color: currentColor; }
@media (hover: hover) {
	[data-ts=link][data-tone=inline] > [data-ts-part=control]:hover { text-decoration-color: currentColor; }
	/* An accent link keeps its ink and answers hover with an underline. */
	[data-ts=link]:is([data-tone=accent], :not([data-tone])) > [data-ts-part=control]:hover {
		text-decoration: underline; text-underline-offset: 3px;
	}
}
/* A field reads from the start whatever its parent aligns (an end-aligned stack's \`text-align: end\`). */
:where([data-ts=textField], [data-ts=select], [data-ts=textArea], [data-ts=searchField], [data-ts=datePicker]) { text-align: start; }
/* The field's box shows focus (the kit's \`focus:border-ring/70 focus:ring-3 ring-ring/20\`), not the input. */
:is([data-ts=textField], [data-ts=select]) [data-ts-part=control] > :is(input, select) {
	min-width: 0;
	outline: none;
}
:is([data-ts=textArea] [data-ts-part=label] > textarea, [data-ts=searchField] > input) { outline: none; }
:is([data-ts=textField], [data-ts=select], [data-ts=searchField]) input::placeholder,
[data-ts=textArea] textarea::placeholder { color: var(--ts-color-muted-fg); opacity: 1; }
/* Forced colours drop the halo and force the edge, so the box also carries an outline only they draw. */
:is([data-ts=textField], [data-ts=select]) [data-ts-part=control]:has(> :is(input, select):focus),
[data-ts=textArea] [data-ts-part=label] > textarea:focus,
[data-ts=searchField]:has(> input:focus) {
	border-color: var(--ts-color-focus-ring);
	box-shadow: 0 0 0 3px var(--ts-color-focus-halo);
	outline: 2px solid transparent;
}
:is([data-ts=textField], [data-ts=select])[data-invalid] [data-ts-part=control]:has(> input:focus),
[data-ts=textArea][data-invalid] [data-ts-part=label] > textarea:focus {
	border-color: var(--ts-color-invalid-border);
	box-shadow: 0 0 0 3px var(--ts-color-invalid-halo);
}
[data-ts=textArea] textarea { resize: vertical; }
/* A read-only field is not a target: its box keeps its look under the pointer. */
@media (hover: hover) {
	[data-ts=textField][data-read-only]:not([data-disabled]):hover > [data-ts-part=label] > [data-ts-part=control] {
		background-color: transparent;
	}
}
/* The native select takes a press anywhere in the box: it runs under the box's padding and the
   chevron, with that room as its own padding. The padding is the recipe's \`control.paddingX\`. */
[data-ts=select]:not([data-searchable]) [data-ts-part=control] { --ts-select-pad: calc(var(--ts-space-3-5) - 1px); }
[data-ts=select]:not([data-searchable]) [data-ts-part=control] > select {
	margin-inline: calc(var(--ts-select-pad) * -1) calc((var(--ts-select-pad) + var(--ts-space-2) + var(--ts-space-4)) * -1);
	padding-inline: var(--ts-select-pad) calc(var(--ts-select-pad) + var(--ts-space-2) + var(--ts-space-4));
}
[data-ts=select]:not([data-searchable]) [data-ts-part=control] > [data-ts-part=icon] { pointer-events: none; }
/* The browser fades a disabled select's value; the recipe's disabled ink is the whole look. */
[data-ts=select] [data-ts-part=control] > select:disabled { opacity: 1; }
@media (width >= 48rem) {
	[data-ts=select]:not([data-searchable]) [data-ts-part=control] { --ts-select-pad: calc(var(--ts-space-3) - 1px); }
}
[data-ts=textField] [data-ts-part=input]::-ms-reveal { display: none; }
[data-ts=searchField] input::-webkit-search-cancel-button { display: none; }
[data-ts=textField] :is([data-ts-part=reveal], [data-ts-part=copy]),
[data-ts=searchField] { position: relative; }
/* A leading slot stands first, in place of the search glyph. */
[data-ts=searchField] > [data-ts-slot="leading"] { order: -1; display: inline-flex; }
[data-ts=searchField]:has(> [data-ts-slot="leading"]) > [data-ts-part=icon] { display: none; }
/* The suggestion's rest, at the end of the typed text (\`--ts-completion-at\`, measured by the renderer). */
[data-ts=searchField] > [data-ts-part=completion] {
	position: absolute; inset-inline-start: var(--ts-completion-at, 0px); top: 50%; translate: 0 -50%;
	pointer-events: none; white-space: pre;
}
[data-ts=searchField] > [data-ts-part=completion][hidden], [data-ts=searchField] > [data-ts-part=token][hidden] { display: none; }
/* A brand's colour as data (tokenColor): the pill fills with it, in the ink the renderer chose. */
[data-ts=searchField] > [data-ts-part=token][data-colored] { background: var(--ts-token-color); color: var(--ts-token-ink); }
/* A command field takes no focus edge: the surface it heads is its frame. */
[data-ts=searchField][data-style="bare"]:has(> input:focus) { box-shadow: none; border-color: transparent; }
[data-ts=searchField] > [data-ts-part=shortcut] {
	position: absolute; inset-inline-end: calc(var(--ts-space-2) - 1px); pointer-events: none;
	/* Centred on the field; its bottom edge is heavier, as a key's. */
	top: 50%; translate: 0 -50%;
	border-bottom-color: var(--ts-color-border-hover);
}
/* A placeholder longer than the field ends in an ellipsis; it stops short of the key cap, which shows
   from the regular size class. */
[data-ts=searchField] > input { text-overflow: ellipsis; }
@media (width >= 48rem) {
	[data-ts=searchField]:has(> [data-ts-part=shortcut]:not([hidden])) > input { padding-inline-end: var(--ts-space-7); }
}
[data-ts=select][data-searchable] [data-ts-part=button] {
	display: grid;
	place-items: center;
	cursor: pointer;
}
[data-ts=textField] :is([data-ts-part=reveal], [data-ts-part=copy]):is(:hover, :focus-visible):not(:disabled) {
	color: var(--ts-color-fg);
}
:is([data-ts=textField] :is([data-ts-part=reveal], [data-ts-part=copy]), [data-ts=dropZone]):focus-visible {
	outline: 2px solid var(--ts-color-ring);
	outline-offset: 2px;
}
[data-ts=select] > [data-ts-part=status] {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}
[data-ts=select] [data-ts-part=listbox] { max-height: 24rem; overscroll-behavior: contain; }
[data-ts=select] [data-ts-part=group] + [data-ts-part=group] { margin-top: var(--ts-space-4); }
[data-ts=select] [data-ts-part=option] { cursor: default; user-select: none; }
/* One highlighted row: a moving pointer sets it too (\`select.ts\`), so there is no \`:hover\` look. */
[data-ts=select] [data-ts-part=option][data-highlighted]:not([data-disabled]) {
	background: var(--ts-color-wash-strong);
}
[data-ts=select] [data-ts-part=option][data-disabled] { opacity: 0.5; }
[data-ts=select] [data-ts-part=content]:empty { display: none; }
[data-ts=dropZone] { cursor: pointer; }
[data-ts=dropZone]:is(:disabled, [data-loading]) { cursor: default; }
[data-ts=toggle]:not([data-style=checkbox]) > [data-ts-part=control] { inline-size: var(--ts-space-10); align-self: start; }
[data-ts=toggle] > [data-ts-part=control] > [data-ts-part=thumb] {
	transition: translate var(--ts-duration-normal) var(--ts-easing-out);
}
[data-ts=toggle][data-selected] > [data-ts-part=control] > [data-ts-part=thumb] { translate: var(--ts-space-4) 0; }
@media (width >= 48rem) {
	[data-ts=toggle]:not([data-style=checkbox]) > [data-ts-part=control] { inline-size: var(--ts-space-8); }
	[data-ts=toggle][data-selected] > [data-ts-part=control] > [data-ts-part=thumb] { translate: var(--ts-space-3) 0; }
}
@media (hover: hover) {
	[data-ts=toggle]:not([data-style=checkbox], [data-selected], [data-disabled]):hover > [data-ts-part=control] {
		background-color: var(--ts-color-toggle-track-hover);
	}
}
@media (prefers-reduced-motion: reduce) {
	[data-ts=toggle] > [data-ts-part=control] > [data-ts-part=thumb] { transition: none; }
}
/* Forced colours drop the track's fill and edge: a real border, the system's highlight while on.
   The \`button\` in these selectors lifts them over the recipe's rules of the same shape. */
@media (forced-colors: active) {
	[data-ts=toggle]:not([data-style=checkbox]) > button[data-ts-part=control] { border: 1px solid ButtonText; }
	[data-ts=toggle]:not([data-style=checkbox]) > button[data-ts-part=control] > [data-ts-part=thumb] { background-color: ButtonText; }
	[data-ts=toggle]:not([data-style=checkbox])[data-selected] > button[data-ts-part=control] {
		background-color: Highlight; border-color: Highlight;
	}
	[data-ts=toggle]:not([data-style=checkbox])[data-selected] > button[data-ts-part=control] > [data-ts-part=thumb] {
		background-color: HighlightText;
	}
	[data-ts=toggle]:not([data-style=checkbox])[data-disabled] > button[data-ts-part=control] { border-color: GrayText; }
	[data-ts=toggle]:not([data-style=checkbox])[data-disabled] > button[data-ts-part=control] > [data-ts-part=thumb] {
		background-color: GrayText;
	}
}
/* Touch (the schema's 44pt targets): a small control's hit area grows to 44px around its centre.
   Inside a field's box it sits under the box's own content (\`z-index: -1\` in the isolated box), so it
   takes only the room around the button, never a press on the input, and it stays inside the box. */
@media (pointer: coarse) {
	[data-ts=button]:is([data-variant=chip], :is([data-icon-only], [data-compact-icon-only]):is([data-size=xsmall], [data-size=small])),
	[data-ts=select][data-searchable] [data-ts-part=button] { position: relative; }
	[data-ts=button]:is([data-variant=chip], :is([data-icon-only], [data-compact-icon-only]):is([data-size=xsmall], [data-size=small]))::after,
	[data-ts=textField] :is([data-ts-part=reveal], [data-ts-part=copy])::after,
	[data-ts=select][data-searchable] [data-ts-part=button]::after {
		content: ""; position: absolute; top: 50%; left: 50%; translate: -50% -50%;
		width: max(100%, 2.75rem); height: max(100%, 2.75rem);
	}
	:is([data-ts=textField], [data-ts=select][data-searchable]) [data-ts-part=control] { isolation: isolate; }
	[data-ts=textField] :is([data-ts-part=reveal], [data-ts-part=copy])::after,
	[data-ts=select][data-searchable] [data-ts-part=button]::after { z-index: -1; }
	/* A chip's own area sits under its content and under its remove mark's area, so a tap on the mark
	   is \`remove\`, not \`press\`. */
	[data-ts=button][data-variant=chip] { isolation: isolate; }
	[data-ts=button][data-variant=chip]::after { z-index: -2; }
	/* A remove mark's area is the button's end, a little past its edges and under its label. */
	[data-ts=button][data-removable] { position: relative; isolation: isolate; }
	[data-ts=button][data-removable] > [data-ts-part=remove]::after {
		content: ""; position: absolute; z-index: -1;
		inset-block: calc(var(--ts-space-1) * -1); inset-inline-end: calc(var(--ts-space-2) * -1);
		width: 2.75rem;
	}
}
/* A regular field's box is 36px tall: the area keeps to it. */
@media (pointer: coarse) and (width >= 48rem) {
	[data-ts=textField] :is([data-ts-part=reveal], [data-ts-part=copy])::after,
	[data-ts=select][data-searchable] [data-ts-part=button]::after { height: max(100%, var(--ts-space-9)); }
}
[data-ts=composer] {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	grid-template-areas: "above above" "input input" "actions send";
}
[data-ts=composer] > [data-ts-part=content] { display: contents; }
[data-ts=composer] > [data-ts-part=content] > [data-ts-slot=above] { grid-area: above; }
[data-ts=composer] > [data-ts-part=content] > [data-ts-slot=actions] { grid-area: actions; }
[data-ts=composer] > [data-ts-part=input] { grid-area: input; field-sizing: content; resize: none; }
[data-ts=composer] > [data-ts-part=send] { grid-area: send; }
`

const installed = new WeakSet<Document>()

/** Adds the controls' renderer stylesheet to `document` once. */
export const ensureStyles = (document: Document) => {
	if (installed.has(document)) return
	installed.add(document)
	const style = document.createElement("style")
	style.dataset.tsRenderer = "controls"
	style.textContent = css
	document.head.append(style)
}
