/**
 * What the controls' web renderers own and a recipe cannot say (C3 `rendererFeatures`): focus rings,
 * the press scale, touch hit areas, forced colours, the composer's slot placement (a grid over a
 * `display: contents` content parent) and its growing textarea, and the toggle track and thumb slide.
 * One stylesheet per document, tokens only; recipes style everything else.
 */
const css = `
/* A button's key cap (\`pk0-action-shortcut\`) sits close to the label's end and leaves on phones, as \`max-md:hidden\`. */
[data-hz=button] > [data-hz-part=shortcut] { margin-inline-end: calc(var(--hz-space-0_5) * -1); font-family: inherit; }
@media (width < 48rem) { [data-hz=button] > [data-hz-part=shortcut] { display: none; } }
/* \`compactIconOnly\` (\`p5-adaptive\`): on a phone the icon alone, square at \`iconOnly\`'s size; the label
   stays in the button, out of sight, as its accessible name. From the regular size class a labelled button. */
@media (width < 48rem) {
	[data-hz=button][data-compact-icon-only][data-compact-icon-only] {
		position: relative; width: var(--hz-space-11); height: var(--hz-space-11); min-height: 0; padding: 0; gap: 0;
		flex-shrink: 0;
	}
	[data-hz=button][data-compact-icon-only][data-size=large] { width: var(--hz-space-12); height: var(--hz-space-12); }
	[data-hz=button][data-compact-icon-only][data-size=small] { width: var(--hz-space-10); height: var(--hz-space-10); }
	[data-hz=button][data-compact-icon-only]:is([data-size=xsmall], [data-size=toolbar]) { width: var(--hz-space-8); height: var(--hz-space-8); }
	[data-hz=button][data-compact-icon-only] > [data-hz-part=label] {
		position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
	}
	[data-hz=button][data-compact-icon-only] > :is([data-hz-part=detail], [data-hz-part=trailingIcon], [data-hz-part=shortcut]) { display: none; }
}
:where([data-hz=button], [data-hz=link] > [data-hz-part=control], [data-hz=toggle] > [data-hz-part=control],
	[data-hz=composer] > [data-hz-part=send]):focus-visible {
	outline: 2px solid var(--hz-color-ring);
	outline-offset: 2px;
}
:where([data-hz=composer]) :is(input, textarea):focus-visible {
	outline: 2px solid var(--hz-color-focus-ring);
	outline-offset: 0;
}
/* The contract's press (\`MOTION.md\`): 0.98 at once, eased back on release. The doubled attribute
   lifts the property list over the recipe's own. */
[data-hz=button][data-hz] { transition-property: color, background-color, border-color, box-shadow, opacity, scale; }
[data-hz=button]:active:not(:disabled, [data-disabled], [data-loading]) { scale: 0.98; transition-duration: 0s; }
/* A loading button with no icon draws its spinner over the label, which keeps its room: the width holds. */
[data-hz=button]:has(> [data-hz-spinner][data-over]) { position: relative; }
[data-hz=button]:has(> [data-hz-spinner][data-over]) > [data-hz-spinner][data-over] { position: absolute; inset: 0; margin: auto; }
[data-hz=button]:has(> [data-hz-spinner][data-over]) > :not([data-hz-spinner]) { opacity: 0; }
/* The spinner draws in the label's ink, not the icon's muted one: its ring is already a quarter of it. */
[data-hz=button][data-loading] > [data-hz-part=icon][data-hz-spinner] { color: inherit; }
/* A link's focus ring follows a rounded box, as a button's does. */
[data-hz=link] > [data-hz-part=control] { border-radius: var(--hz-radius-sm); }
/* An inline link is underlined like today's sentence links, with a hairline that is quiet until the
   link is hovered or focused: the sentence's ink is already \`fg\`, so the underline is what answers. */
[data-hz=link][data-tone=inline] > [data-hz-part=control] {
	text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px;
	text-decoration-color: color-mix(in oklab, currentColor 40%, transparent);
	transition-property: color, text-decoration-color;
}
[data-hz=link][data-tone=inline] > [data-hz-part=control]:focus-visible { text-decoration-color: currentColor; }
@media (hover: hover) {
	[data-hz=link][data-tone=inline] > [data-hz-part=control]:hover { text-decoration-color: currentColor; }
	/* An accent link keeps its ink and answers hover with an underline. */
	[data-hz=link]:is([data-tone=accent], :not([data-tone])) > [data-hz-part=control]:hover {
		text-decoration: underline; text-underline-offset: 3px;
	}
}
/* A field reads from the start whatever its parent aligns (an end-aligned stack's \`text-align: end\`). */
:where([data-hz=textField], [data-hz=select], [data-hz=textArea], [data-hz=searchField], [data-hz=datePicker]) { text-align: start; }
/* The field's box shows focus (the kit's \`focus:border-ring/70 focus:ring-3 ring-ring/20\`), not the input. */
:is([data-hz=textField], [data-hz=select]) [data-hz-part=control] > :is(input, select) {
	min-width: 0;
	outline: none;
}
:is([data-hz=textArea] [data-hz-part=label] > textarea, [data-hz=searchField] > input) { outline: none; }
:is([data-hz=textField], [data-hz=select], [data-hz=searchField]) input::placeholder,
[data-hz=textArea] textarea::placeholder { color: var(--hz-color-muted-fg); opacity: 1; }
/* Forced colours drop the halo and force the edge, so the box also carries an outline only they draw. */
:is([data-hz=textField], [data-hz=select]) [data-hz-part=control]:has(> :is(input, select):focus),
[data-hz=textArea] [data-hz-part=label] > textarea:focus,
[data-hz=searchField]:has(> input:focus) {
	border-color: var(--hz-color-focus-ring);
	box-shadow: 0 0 0 3px var(--hz-color-focus-halo);
	outline: 2px solid transparent;
}
:is([data-hz=textField], [data-hz=select])[data-invalid] [data-hz-part=control]:has(> input:focus),
[data-hz=textArea][data-invalid] [data-hz-part=label] > textarea:focus {
	border-color: var(--hz-color-invalid-border);
	box-shadow: 0 0 0 3px var(--hz-color-invalid-halo);
}
[data-hz=textArea] textarea { resize: vertical; }
/* A read-only field is not a target: its box keeps its look under the pointer. */
@media (hover: hover) {
	[data-hz=textField][data-read-only]:not([data-disabled]):hover > [data-hz-part=label] > [data-hz-part=control] {
		background-color: transparent;
	}
}
/* The native select takes a press anywhere in the box: it runs under the box's padding and the
   chevron, with that room as its own padding. The padding is the recipe's \`control.paddingX\`. */
[data-hz=select]:not([data-searchable]) [data-hz-part=control] { --hz-select-pad: calc(var(--hz-space-3_5) - 1px); }
[data-hz=select]:not([data-searchable]) [data-hz-part=control] > select {
	margin-inline: calc(var(--hz-select-pad) * -1) calc((var(--hz-select-pad) + var(--hz-space-2) + var(--hz-space-4)) * -1);
	padding-inline: var(--hz-select-pad) calc(var(--hz-select-pad) + var(--hz-space-2) + var(--hz-space-4));
}
[data-hz=select]:not([data-searchable]) [data-hz-part=control] > [data-hz-part=icon] { pointer-events: none; }
/* The browser fades a disabled select's value; the recipe's disabled ink is the whole look. */
[data-hz=select] [data-hz-part=control] > select:disabled { opacity: 1; }
@media (width >= 48rem) {
	[data-hz=select]:not([data-searchable]) [data-hz-part=control] { --hz-select-pad: calc(var(--hz-space-3) - 1px); }
}
[data-hz=textField] [data-hz-part=input]::-ms-reveal { display: none; }
[data-hz=searchField] input::-webkit-search-cancel-button { display: none; }
[data-hz=textField] :is([data-hz-part=reveal], [data-hz-part=copy]),
[data-hz=searchField] { position: relative; }
[data-hz=searchField] > [data-hz-part=shortcut] {
	position: absolute; inset-inline-end: calc(var(--hz-space-2) - 1px); pointer-events: none;
	/* Today's 18px cap sits on the baseline of a 24px line box centred on the field (2.5px below
	   centre), and its bottom edge is heavier. */
	top: calc(50% - var(--hz-space-px) * 6.5);
	border-bottom-color: var(--hz-color-border-hover);
}
/* A placeholder longer than the field ends in an ellipsis; it stops short of the key cap, which shows
   from the regular size class. */
[data-hz=searchField] > input { text-overflow: ellipsis; }
@media (width >= 48rem) {
	[data-hz=searchField]:has(> [data-hz-part=shortcut]:not([hidden])) > input { padding-inline-end: var(--hz-space-7); }
}
[data-hz=select][data-searchable] [data-hz-part=button] {
	display: grid;
	place-items: center;
	cursor: pointer;
}
[data-hz=textField] :is([data-hz-part=reveal], [data-hz-part=copy]):is(:hover, :focus-visible):not(:disabled) {
	color: var(--hz-color-fg);
}
:is([data-hz=textField] :is([data-hz-part=reveal], [data-hz-part=copy]), [data-hz=dropZone]):focus-visible {
	outline: 2px solid var(--hz-color-ring);
	outline-offset: 2px;
}
[data-hz=select] > [data-hz-part=status] {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}
[data-hz=select] [data-hz-part=listbox] { max-height: 24rem; overscroll-behavior: contain; }
[data-hz=select] [data-hz-part=group] + [data-hz-part=group] { margin-top: var(--hz-space-4); }
[data-hz=select] [data-hz-part=option] { cursor: default; user-select: none; }
/* One highlighted row: a moving pointer sets it too (\`select.ts\`), so there is no \`:hover\` look. */
[data-hz=select] [data-hz-part=option][data-highlighted]:not([data-disabled]) {
	background: var(--hz-color-wash-strong);
}
[data-hz=select] [data-hz-part=option][data-disabled] { opacity: 0.5; }
[data-hz=select] [data-hz-part=content]:empty { display: none; }
[data-hz=dropZone] { cursor: pointer; }
[data-hz=dropZone]:is(:disabled, [data-loading]) { cursor: default; }
[data-hz=toggle]:not([data-style=checkbox]) > [data-hz-part=control] { inline-size: var(--hz-space-10); align-self: start; }
[data-hz=toggle] > [data-hz-part=control] > [data-hz-part=thumb] {
	transition: translate var(--hz-duration-normal) var(--hz-ease-out);
}
[data-hz=toggle][data-selected] > [data-hz-part=control] > [data-hz-part=thumb] { translate: var(--hz-space-4) 0; }
@media (width >= 48rem) {
	[data-hz=toggle]:not([data-style=checkbox]) > [data-hz-part=control] { inline-size: var(--hz-space-8); }
	[data-hz=toggle][data-selected] > [data-hz-part=control] > [data-hz-part=thumb] { translate: var(--hz-space-3) 0; }
}
@media (hover: hover) {
	[data-hz=toggle]:not([data-style=checkbox], [data-selected], [data-disabled]):hover > [data-hz-part=control] {
		background-color: var(--hz-color-toggle-track-hover);
	}
}
@media (prefers-reduced-motion: reduce) {
	[data-hz=toggle] > [data-hz-part=control] > [data-hz-part=thumb] { transition: none; }
}
/* Forced colours drop the track's fill and edge: a real border, the system's highlight while on.
   The \`button\` in these selectors lifts them over the recipe's rules of the same shape. */
@media (forced-colors: active) {
	[data-hz=toggle]:not([data-style=checkbox]) > button[data-hz-part=control] { border: 1px solid ButtonText; }
	[data-hz=toggle]:not([data-style=checkbox]) > button[data-hz-part=control] > [data-hz-part=thumb] { background-color: ButtonText; }
	[data-hz=toggle]:not([data-style=checkbox])[data-selected] > button[data-hz-part=control] {
		background-color: Highlight; border-color: Highlight;
	}
	[data-hz=toggle]:not([data-style=checkbox])[data-selected] > button[data-hz-part=control] > [data-hz-part=thumb] {
		background-color: HighlightText;
	}
	[data-hz=toggle]:not([data-style=checkbox])[data-disabled] > button[data-hz-part=control] { border-color: GrayText; }
	[data-hz=toggle]:not([data-style=checkbox])[data-disabled] > button[data-hz-part=control] > [data-hz-part=thumb] {
		background-color: GrayText;
	}
}
/* Touch (the schema's 44pt targets): a small control's hit area grows to 44px around its centre.
   Inside a field's box it sits under the box's own content (\`z-index: -1\` in the isolated box), so it
   takes only the room around the button, never a press on the input, and it stays inside the box. */
@media (pointer: coarse) {
	[data-hz=button]:is([data-variant=chip], :is([data-icon-only], [data-compact-icon-only]):is([data-size=xsmall], [data-size=small])),
	[data-hz=select][data-searchable] [data-hz-part=button] { position: relative; }
	[data-hz=button]:is([data-variant=chip], :is([data-icon-only], [data-compact-icon-only]):is([data-size=xsmall], [data-size=small]))::after,
	[data-hz=textField] :is([data-hz-part=reveal], [data-hz-part=copy])::after,
	[data-hz=select][data-searchable] [data-hz-part=button]::after {
		content: ""; position: absolute; top: 50%; left: 50%; translate: -50% -50%;
		width: max(100%, 2.75rem); height: max(100%, 2.75rem);
	}
	:is([data-hz=textField], [data-hz=select][data-searchable]) [data-hz-part=control] { isolation: isolate; }
	[data-hz=textField] :is([data-hz-part=reveal], [data-hz-part=copy])::after,
	[data-hz=select][data-searchable] [data-hz-part=button]::after { z-index: -1; }
	/* A chip's own area sits under its content and under its remove mark's area, so a tap on the mark
	   is \`remove\`, not \`press\`. */
	[data-hz=button][data-variant=chip] { isolation: isolate; }
	[data-hz=button][data-variant=chip]::after { z-index: -2; }
	/* A remove mark's area is the button's end, a little past its edges and under its label. */
	[data-hz=button][data-removable] { position: relative; isolation: isolate; }
	[data-hz=button][data-removable] > [data-hz-part=remove]::after {
		content: ""; position: absolute; z-index: -1;
		inset-block: calc(var(--hz-space-1) * -1); inset-inline-end: calc(var(--hz-space-2) * -1);
		width: 2.75rem;
	}
}
/* A regular field's box is 36px tall: the area keeps to it. */
@media (pointer: coarse) and (width >= 48rem) {
	[data-hz=textField] :is([data-hz-part=reveal], [data-hz-part=copy])::after,
	[data-hz=select][data-searchable] [data-hz-part=button]::after { height: max(100%, var(--hz-space-9)); }
}
[data-hz=composer] {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	grid-template-areas: "above above" "input input" "actions send";
}
[data-hz=composer] > [data-hz-part=content] { display: contents; }
[data-hz=composer] > [data-hz-part=content] > [data-hz-slot=above] { grid-area: above; }
[data-hz=composer] > [data-hz-part=content] > [data-hz-slot=actions] { grid-area: actions; }
[data-hz=composer] > [data-hz-part=input] { grid-area: input; field-sizing: content; resize: none; }
[data-hz=composer] > [data-hz-part=send] { grid-area: send; }
`

const installed = new WeakSet<Document>()

/** Adds the controls' renderer stylesheet to `document` once. */
export const ensureStyles = (document: Document) => {
	if (installed.has(document)) return
	installed.add(document)
	const style = document.createElement("style")
	style.dataset.hzRenderer = "controls"
	style.textContent = css
	document.head.append(style)
}
