/**
 * What the controls' web renderers own and a recipe cannot say (C3 `rendererFeatures`): focus rings,
 * the composer's slot placement (a grid over a `display: contents` content parent) and its growing
 * textarea, and the toggle track and thumb slide. One stylesheet per document, tokens only; recipes style everything else.
 */
const css = `
/* A button's key cap (\`pk0-action-shortcut\`) sits close to the label's end and leaves on phones, as \`max-md:hidden\`. */
[data-hz=button] > [data-hz-part=shortcut] { margin-inline-end: calc(var(--hz-space-0_5) * -1); font-family: inherit; }
@media (width < 48rem) { [data-hz=button] > [data-hz-part=shortcut] { display: none; } }
:where([data-hz=button], [data-hz=link] > [data-hz-part=control], [data-hz=toggle] > [data-hz-part=control],
	[data-hz=composer] > [data-hz-part=send]):focus-visible {
	outline: 2px solid var(--hz-color-ring);
	outline-offset: 2px;
}
:where([data-hz=textArea], [data-hz=searchField], [data-hz=composer]) :is(input, textarea):focus-visible {
	outline: 2px solid color-mix(in oklab, var(--hz-color-ring) 70%, transparent);
	outline-offset: 0;
}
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
}
/* A field reads from the start whatever its parent aligns (an end-aligned stack's \`text-align: end\`). */
:where([data-hz=textField], [data-hz=select], [data-hz=textArea], [data-hz=searchField], [data-hz=datePicker]) { text-align: start; }
/* The field's box shows focus (the kit's \`focus:border-ring/70 focus:ring-3 ring-ring/20\`), not the input. */
:is([data-hz=textField], [data-hz=select]) [data-hz-part=control] > :is(input, select) {
	min-width: 0;
	outline: none;
}
:is([data-hz=textField], [data-hz=select], [data-hz=searchField]) input::placeholder { color: var(--hz-color-muted-fg); opacity: 1; }
:is([data-hz=textField], [data-hz=select]) [data-hz-part=control]:has(> :is(input, select):focus) {
	border-color: var(--hz-color-focus-ring);
	box-shadow: 0 0 0 3px var(--hz-color-focus-halo);
}
:is([data-hz=textField], [data-hz=select])[data-invalid] [data-hz-part=control]:has(> input:focus) {
	border-color: var(--hz-color-invalid-border);
	box-shadow: 0 0 0 3px var(--hz-color-invalid-halo);
}
[data-hz=textField] [data-hz-part=input]::-ms-reveal { display: none; }
[data-hz=textField] :is([data-hz-part=reveal], [data-hz-part=copy]),
[data-hz=searchField] { position: relative; }
[data-hz=searchField] > [data-hz-part=shortcut] {
	position: absolute; inset-inline-end: calc(var(--hz-space-2) - 1px); pointer-events: none;
	/* Today's 18px cap sits on the baseline of a 24px line box centred on the field (2.5px below
	   centre), and its bottom edge is heavier. */
	top: calc(50% - var(--hz-space-px) * 6.5);
	border-bottom-color: var(--hz-color-border-hover);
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
[data-hz=searchField] { position: relative; }
[data-hz=searchField] > [data-hz-part=shortcut] {
	position: absolute; inset-inline-end: calc(var(--hz-space-2) - 1px); pointer-events: none;
	/* Today's 18px cap sits on the baseline of a 24px line box centred on the field (2.5px below
	   centre), and its bottom edge is heavier. */
	top: calc(50% - var(--hz-space-px) * 6.5);
	border-bottom-color: var(--hz-color-border-hover);
}
[data-hz=select][data-searchable] [data-hz-part=button] { cursor: default; }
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
[data-hz=select] [data-hz-part=option]:is([data-highlighted], :hover):not([data-disabled]) {
	background: var(--hz-color-wash-strong);
}
[data-hz=select] [data-hz-part=option][data-disabled] { opacity: 0.5; }
[data-hz=select] [data-hz-part=content]:empty { display: none; }
[data-hz=dropZone] { cursor: pointer; }
[data-hz=dropZone]:is(:disabled, [data-loading]) { cursor: default; }
[data-hz=toggle]:not([data-style=checkbox]) > [data-hz-part=control] { inline-size: var(--hz-space-10); align-self: start; }
[data-hz=toggle] > [data-hz-part=control] > [data-hz-part=thumb] {
	transition: translate var(--hz-duration-normal) var(--hz-ease-inOut);
}
[data-hz=toggle][data-selected] > [data-hz-part=control] > [data-hz-part=thumb] { translate: var(--hz-space-4) 0; }
@media (width >= 40rem) {
	[data-hz=toggle]:not([data-style=checkbox]) > [data-hz-part=control] { inline-size: var(--hz-space-8); }
	[data-hz=toggle][data-selected] > [data-hz-part=control] > [data-hz-part=thumb] { translate: var(--hz-space-3) 0; }
}
@media (prefers-reduced-motion: reduce) {
	[data-hz=toggle] > [data-hz-part=control] > [data-hz-part=thumb] { transition: none; }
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
