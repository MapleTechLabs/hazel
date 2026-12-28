/**
 * What the choice controls' web renderers own and a recipe cannot say (`rendererFeatures`): focus rings,
 * a disabled option inside an enabled group, the invalid edge, a selected segment's raised edge, the
 * card grid and joined column, the slider's positions and drag, the checkbox's well, touch hit areas and
 * forced colours. An option's selected and hover looks are the recipe's part states. Tokens only.
 */
const group = `[data-ts=choiceGroup]`
const options = `${group} > [data-ts-part=options]`
const option = `${options} > [data-ts-part=option]`
const box = `[data-ts-part=indicator] > [data-ts-part=box]`
const style = (name: string) =>
	name === "list" ? `${group}:is([data-style=list], :not([data-style]))` : `${group}[data-style=${name}]`
const optionOf = (name: string) => `${style(name)} > [data-ts-part=options] > [data-ts-part=option]`
const mix = (color: string, percent: number) =>
	`color-mix(in oklab, var(--ts-color-${color}) ${percent}%, transparent)`
const halo = `0 0 0 3px var(--ts-color-focus-halo)`
const checkbox = `[data-ts=toggle][data-style=checkbox]`
const checkboxBox = `${checkbox} > [data-ts-part=control] > [data-ts-part=box]`
/** A 44px hit area around a small target's centre, for touch (the schema's 44pt targets). */
const hitArea = `content: ""; position: absolute; top: 50%; left: 50%; translate: -50% -50%; width: max(100%, 2.75rem); height: max(100%, 2.75rem);`

const css = `
${option} { cursor: default; text-align: start; outline: none; }
${option}:disabled { cursor: default; }
${group}:not([data-disabled]) > [data-ts-part=options] > [data-ts-part=option][data-disabled] { opacity: 0.5; }

${option} > ${box} > [data-ts-part=mark] { transition: background-color var(--ts-duration-fast) var(--ts-easing-out); }
${group}[data-multiple] > [data-ts-part=options] > [data-ts-part=option] > ${box} > [data-ts-part=mark] > svg { display: block; width: 100%; height: 100%; }
${group}[data-invalid] > [data-ts-part=options] > [data-ts-part=option] > ${box} { box-shadow: inset 0 0 0 1px var(--ts-color-invalid-border); }
${group}[data-invalid] > [data-ts-part=options] > [data-ts-part=option][data-selected] > ${box} { background-color: var(--ts-color-danger); }
${option}:focus-visible > ${box} { box-shadow: inset 0 0 0 1px var(--ts-color-ring), ${halo}; }
/* The rings above are box shadows, which forced colours drop: only they draw this outline. */
${option}:focus-visible { outline: 2px solid transparent; outline-offset: 2px; }

${optionOf("cards")} { position: relative; }
${optionOf("cards")}[data-selected] { z-index: 1; }
${optionOf("cards")} > [data-ts-part=optionText] { min-width: 0; overflow-wrap: anywhere; }
${optionOf("cards")}[data-selected]:hover { background-color: color-mix(in oklab, var(--ts-color-primary-subtle) 90%, transparent); }
${optionOf("cards")}:focus-visible { z-index: 1; box-shadow: inset 0 0 0 1px var(--ts-color-focus-ring), ${halo}; }
${optionOf("cards")} > [data-ts-part=optionIcon] > svg { display: block; width: 100%; height: 100%; }
${style("cards")}:is([data-columns="1"], :not([data-columns])) > [data-ts-part=options] > [data-ts-part=option] { border-radius: 0; }
${style("cards")}:is([data-columns="1"], :not([data-columns])) > [data-ts-part=options] > [data-ts-part=option] + [data-ts-part=option] { margin-top: -1px; }
${style("cards")}:is([data-columns="1"], :not([data-columns])) > [data-ts-part=options] > [data-ts-part=option]:first-child {
	border-start-start-radius: calc(var(--ts-radius-lg) - 1px);
	border-start-end-radius: calc(var(--ts-radius-lg) - 1px);
}
${style("cards")}:is([data-columns="1"], :not([data-columns])) > [data-ts-part=options] > [data-ts-part=option]:last-child {
	border-end-start-radius: calc(var(--ts-radius-lg) - 1px);
	border-end-end-radius: calc(var(--ts-radius-lg) - 1px);
}
/* Picture cards (a display mode's illustration) keep their row on a phone: stacked, each would be a screen high. */
${style("cards")}[data-columns="3"]:has([data-ts-part=optionImage]) > [data-ts-part=options] { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
@media (width >= 48rem) {
	${style("cards")}[data-columns="2"] > [data-ts-part=options] { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
	${style("cards")}[data-columns="3"] > [data-ts-part=options] { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

/* A track wider than its column (six mute lengths on a phone) wraps its segments onto another line,
   so every choice stays in sight instead of spilling out or hiding past a scroll. */
${style("segmented")} { max-inline-size: 100%; }
${style("segmented")} > [data-ts-part=options] { max-inline-size: 100%; flex-wrap: wrap; }
${optionOf("segmented")} { flex-shrink: 0; }
${optionOf("segmented")}[data-selected] {
	box-shadow: 0 0 0 1px ${mix("fg", 10)}, var(--ts-shadow-xs);
}
${optionOf("segmented")}:focus-visible, ${optionOf("chips")}:focus-visible { box-shadow: 0 0 0 2px var(--ts-color-focus-ring); }
:is(${optionOf("segmented")}, ${optionOf("chips")}) > [data-ts-part=optionIcon] > svg { display: block; width: 100%; height: 100%; }
${optionOf("swatches")} { cursor: pointer; forced-color-adjust: none; }
${optionOf("swatches")}:is([data-selected], :focus-visible) { outline: 2px solid var(--ts-color-ring); outline-offset: 2px; }

${checkbox} > [data-ts-part=control] { outline: none; }
${checkboxBox} > [data-ts-part=mark] > svg { display: block; width: 100%; height: 100%; }
@media (hover: hover) {
	${checkbox}:not([data-selected], [data-indeterminate], [data-disabled]):hover > [data-ts-part=control] > [data-ts-part=box] {
		box-shadow: inset 0 0 0 1px var(--ts-color-control-hover-edge);
	}
}
${checkbox}[data-disabled]:not([data-selected], [data-indeterminate]) > [data-ts-part=control] > [data-ts-part=box] {
	background-color: var(--ts-color-muted);
}
${checkbox} > [data-ts-part=control]:focus-visible { outline: 2px solid transparent; outline-offset: 2px; }
${checkbox} > [data-ts-part=control]:focus-visible > [data-ts-part=box] {
	box-shadow: inset 0 0 0 1px var(--ts-color-ring), ${halo};
}

/* Forced colours drop fills and box-shadow edges: the box takes a real border, and the system's
   highlight while chosen. A swatch keeps its own colour (\`forced-color-adjust\` above). The
   \`button\` in the checkbox's selectors lifts them over the recipe's rules of the same shape. */
@media (forced-colors: active) {
	:is(${style("list")}, ${style("cards")}) > [data-ts-part=options] > [data-ts-part=option] > ${box},
	${checkboxBox} { border: 1px solid ButtonText; }
	:is(${style("list")}, ${style("cards")}) > [data-ts-part=options] > [data-ts-part=option][data-selected] > ${box},
	${checkbox}:is([data-selected], [data-indeterminate]) > button[data-ts-part=control] > [data-ts-part=box] {
		background-color: Highlight; border-color: Highlight; color: HighlightText;
	}
	${group}:not([data-multiple]) > [data-ts-part=options] > [data-ts-part=option][data-selected] > ${box} > [data-ts-part=mark] {
		background-color: HighlightText;
	}
	:is(${style("list")}, ${style("cards")}) > [data-ts-part=options] > [data-ts-part=option][data-disabled] > ${box},
	${checkbox}[data-disabled] > button[data-ts-part=control] > [data-ts-part=box] { border-color: GrayText; }
}

[data-ts=slider] { user-select: none; }
/* The track's margins make room for the thumb, which is taller: nothing hangs outside the slider's
   box. A touch on the track still scrolls the page up and down; along the track it drags. */
[data-ts=slider] > [data-ts-part=track] {
	position: relative; margin-block: calc((var(--ts-space-5) - var(--ts-space-1-5)) / 2); touch-action: pan-y;
}
[data-ts=slider] > [data-ts-part=track] > [data-ts-part=fill] {
	position: absolute; inset-block: 0; inset-inline-start: 0; inline-size: var(--ts-slider-at); pointer-events: none;
}
/* A live reading (\`level\`) takes the fill's place: quiet until it reaches the thumb, then the success ink. */
[data-ts=slider][data-metered] > [data-ts-part=track] > [data-ts-part=fill] { display: none; }
[data-ts=slider] > [data-ts-part=track] > [data-ts-part=level] {
	position: absolute; inset-block: 0; inset-inline-start: 0; inline-size: var(--ts-slider-level, 0%); pointer-events: none;
	opacity: 0.5; transition: inline-size var(--ts-duration-micro) linear, background-color var(--ts-duration-micro) var(--ts-easing-out);
}
[data-ts=slider][data-passing] > [data-ts-part=track] > [data-ts-part=level] { background-color: var(--ts-color-success); opacity: 1; }
[data-ts=slider] > [data-ts-part=track] > [data-ts-part=thumb] {
	position: absolute; top: 50%; inset-inline-start: var(--ts-slider-at); translate: -50% -50%;
	cursor: grab; outline: none; touch-action: none;
	transition: scale var(--ts-duration-fast) var(--ts-easing-out), box-shadow var(--ts-duration-fast) var(--ts-easing-out);
}
[data-ts=slider] > [data-ts-part=track] > [data-ts-part=thumb]:focus-visible {
	border-color: var(--ts-color-focus-ring); box-shadow: var(--ts-shadow-sm), ${halo};
	outline: 2px solid transparent; outline-offset: 2px;
}
[data-ts=slider][data-dragging] > [data-ts-part=track] > [data-ts-part=thumb] { scale: 1.1; cursor: grabbing; box-shadow: var(--ts-shadow-md); }
[data-ts=slider][data-disabled] > [data-ts-part=track] > [data-ts-part=thumb] { cursor: default; }
@media (prefers-reduced-motion: reduce) {
	[data-ts=slider] > [data-ts-part=track] > :is([data-ts-part=thumb], [data-ts-part=level]) { transition: none; }
}
@media (forced-colors: active) {
	[data-ts=slider] > [data-ts-part=track] { border: 1px solid ButtonText; }
	[data-ts=slider] > [data-ts-part=track] > :is([data-ts-part=fill], [data-ts-part=level]) { background-color: Highlight; opacity: 1; }
	[data-ts=slider] > [data-ts-part=track] > [data-ts-part=thumb] { background-color: ButtonText; border-color: ButtonText; }
}
/* Touch: a chip, a swatch and the slider's thumb take presses in a 44px area. Inside the isolated
   options row the area sits under the options themselves, so a neighbour's own box always wins. */
@media (pointer: coarse) {
	:is(${style("chips")}, ${style("swatches")}) > [data-ts-part=options] { isolation: isolate; }
	:is(${optionOf("chips")}, ${optionOf("swatches")}) { position: relative; }
	:is(${optionOf("chips")}, ${optionOf("swatches")})::after { ${hitArea} z-index: -1; }
	[data-ts=slider] > [data-ts-part=track] > [data-ts-part=thumb]::after { ${hitArea} }
}

[data-ts=button] > [data-ts-part=remove] > svg { display: block; width: 100%; height: 100%; }
[data-ts=button] > [data-ts-part=trailingIcon] { display: block; }
[data-ts=button][data-variant=filter] { max-width: 100%; align-items: stretch; }
[data-ts=button][data-variant=filter] > :is([data-ts-part=detail], [data-ts-part=label]) { align-self: center; }
[data-ts=button][data-variant=filter] > [data-ts-part=remove] {
	display: flex; align-items: center; justify-content: center; align-self: stretch;
	width: var(--ts-space-10); height: auto; margin-inline-start: var(--ts-space-1-5);
	border-inline-start: 1px solid var(--ts-color-border);
	border-start-end-radius: calc(var(--ts-radius-lg) - 1px); border-end-end-radius: calc(var(--ts-radius-lg) - 1px);
}
[data-ts=button][data-variant=filter] > [data-ts-part=remove] > svg { width: var(--ts-space-3); height: var(--ts-space-3); }
@media (width >= 48rem) {
	[data-ts=button][data-variant=filter] > [data-ts-part=remove] { width: var(--ts-space-7); }
}
[data-ts=button]:not([data-disabled]) > [data-ts-part=remove]:hover { color: var(--ts-color-fg); background-color: var(--ts-color-secondary-hover); }
`

const installed = new WeakSet<Document>()

/** Adds the choice controls' renderer stylesheet to `document` once. */
export const ensureChoiceStyles = (document: Document) => {
	if (installed.has(document)) return
	installed.add(document)
	const sheet = document.createElement("style")
	sheet.dataset.tsRenderer = "choices"
	sheet.textContent = css
	document.head.append(sheet)
}
