/**
 * What the choice controls' web renderers own and a recipe cannot say (C3 `rendererFeatures`): focus
 * rings, a disabled option inside an enabled group, the invalid edge, a selected segment's raised
 * edge, the card grid and joined column, the slider's positions and drag, the checkbox's well, touch
 * hit areas and forced colours. An option's selected and hover looks are the recipe's part states.
 * Tokens only.
 */
const group = `[data-hz=choiceGroup]`
const options = `${group} > [data-hz-part=options]`
const option = `${options} > [data-hz-part=option]`
const box = `[data-hz-part=indicator] > [data-hz-part=box]`
const style = (name: string) =>
	name === "list" ? `${group}:is([data-style=list], :not([data-style]))` : `${group}[data-style=${name}]`
const optionOf = (name: string) => `${style(name)} > [data-hz-part=options] > [data-hz-part=option]`
const mix = (color: string, percent: number) =>
	`color-mix(in oklab, var(--hz-color-${color}) ${percent}%, transparent)`
const halo = `0 0 0 3px var(--hz-color-focus-halo)`
const checkbox = `[data-hz=toggle][data-style=checkbox]`
const checkboxBox = `${checkbox} > [data-hz-part=control] > [data-hz-part=box]`
/** A 44px hit area around a small target's centre, for touch (the schema's 44pt targets). */
const hitArea = `content: ""; position: absolute; top: 50%; left: 50%; translate: -50% -50%; width: max(100%, 2.75rem); height: max(100%, 2.75rem);`

const css = `
${option} { cursor: default; text-align: start; outline: none; }
${option}:disabled { cursor: default; }
${group}:not([data-disabled]) > [data-hz-part=options] > [data-hz-part=option][data-disabled] { opacity: 0.5; }

${option} > ${box} > [data-hz-part=mark] { transition: background-color var(--hz-duration-fast) var(--hz-ease-out); }
${group}[data-multiple] > [data-hz-part=options] > [data-hz-part=option] > ${box} > [data-hz-part=mark] > svg { display: block; width: 100%; height: 100%; }
${group}[data-invalid] > [data-hz-part=options] > [data-hz-part=option] > ${box} { box-shadow: inset 0 0 0 1px var(--hz-color-invalid-border); }
${group}[data-invalid] > [data-hz-part=options] > [data-hz-part=option][data-selected] > ${box} { background-color: var(--hz-color-danger); }
${option}:focus-visible > ${box} { box-shadow: inset 0 0 0 1px var(--hz-color-ring), ${halo}; }
/* The rings above are box shadows, which forced colours drop: only they draw this outline. */
${option}:focus-visible { outline: 2px solid transparent; outline-offset: 2px; }

${optionOf("cards")} { position: relative; }
${optionOf("cards")}[data-selected] { z-index: 1; }
${optionOf("cards")} > [data-hz-part=optionText] { min-width: 0; overflow-wrap: anywhere; }
${optionOf("cards")}[data-selected]:hover { background-color: color-mix(in oklab, var(--hz-color-primary-subtle) 90%, transparent); }
${optionOf("cards")}:focus-visible { z-index: 1; box-shadow: inset 0 0 0 1px var(--hz-color-focus-ring), ${halo}; }
${optionOf("cards")} > [data-hz-part=optionIcon] > svg { display: block; width: 100%; height: 100%; }
${style("cards")}:is([data-columns="1"], :not([data-columns])) > [data-hz-part=options] > [data-hz-part=option] { border-radius: 0; }
${style("cards")}:is([data-columns="1"], :not([data-columns])) > [data-hz-part=options] > [data-hz-part=option] + [data-hz-part=option] { margin-top: -1px; }
${style("cards")}:is([data-columns="1"], :not([data-columns])) > [data-hz-part=options] > [data-hz-part=option]:first-child {
	border-start-start-radius: calc(var(--hz-radius-lg) - 1px);
	border-start-end-radius: calc(var(--hz-radius-lg) - 1px);
}
${style("cards")}:is([data-columns="1"], :not([data-columns])) > [data-hz-part=options] > [data-hz-part=option]:last-child {
	border-end-start-radius: calc(var(--hz-radius-lg) - 1px);
	border-end-end-radius: calc(var(--hz-radius-lg) - 1px);
}
/* Picture cards (a display mode's illustration) keep their row on a phone: stacked, each would be a screen high. */
${style("cards")}[data-columns="3"]:has([data-hz-part=optionImage]) > [data-hz-part=options] { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
@media (width >= 40rem) {
	${style("cards")}[data-columns="2"] > [data-hz-part=options] { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
	${style("cards")}[data-columns="3"] > [data-hz-part=options] { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

/* A track wider than its column (six mute lengths on a phone) wraps its segments onto another line,
   so every choice stays in sight instead of spilling out or hiding past a scroll. */
${style("segmented")} { max-inline-size: 100%; }
${style("segmented")} > [data-hz-part=options] { max-inline-size: 100%; flex-wrap: wrap; }
${optionOf("segmented")} { flex-shrink: 0; }
${optionOf("segmented")}[data-selected] {
	box-shadow: 0 0 0 1px ${mix("fg", 10)}, var(--hz-shadow-xs);
}
${optionOf("segmented")}:focus-visible, ${optionOf("chips")}:focus-visible { box-shadow: 0 0 0 2px var(--hz-color-focus-ring); }
:is(${optionOf("segmented")}, ${optionOf("chips")}) > [data-hz-part=optionIcon] > svg { display: block; width: 100%; height: 100%; }
${optionOf("swatches")} { cursor: pointer; forced-color-adjust: none; }
${optionOf("swatches")}:is([data-selected], :focus-visible) { outline: 2px solid var(--hz-color-ring); outline-offset: 2px; }

${checkbox} > [data-hz-part=control] { outline: none; }
${checkboxBox} > [data-hz-part=mark] > svg { display: block; width: 100%; height: 100%; }
@media (hover: hover) {
	${checkbox}:not([data-selected], [data-indeterminate], [data-disabled]):hover > [data-hz-part=control] > [data-hz-part=box] {
		box-shadow: inset 0 0 0 1px var(--hz-color-control-hover-edge);
	}
}
${checkbox}[data-disabled]:not([data-selected], [data-indeterminate]) > [data-hz-part=control] > [data-hz-part=box] {
	background-color: var(--hz-color-muted);
}
${checkbox} > [data-hz-part=control]:focus-visible { outline: 2px solid transparent; outline-offset: 2px; }
${checkbox} > [data-hz-part=control]:focus-visible > [data-hz-part=box] {
	box-shadow: inset 0 0 0 1px var(--hz-color-ring), ${halo};
}

/* Forced colours drop fills and box-shadow edges: the box takes a real border, and the system's
   highlight while chosen. A swatch keeps its own colour (\`forced-color-adjust\` above). The
   \`button\` in the checkbox's selectors lifts them over the recipe's rules of the same shape. */
@media (forced-colors: active) {
	:is(${style("list")}, ${style("cards")}) > [data-hz-part=options] > [data-hz-part=option] > ${box},
	${checkboxBox} { border: 1px solid ButtonText; }
	:is(${style("list")}, ${style("cards")}) > [data-hz-part=options] > [data-hz-part=option][data-selected] > ${box},
	${checkbox}:is([data-selected], [data-indeterminate]) > button[data-hz-part=control] > [data-hz-part=box] {
		background-color: Highlight; border-color: Highlight; color: HighlightText;
	}
	${group}:not([data-multiple]) > [data-hz-part=options] > [data-hz-part=option][data-selected] > ${box} > [data-hz-part=mark] {
		background-color: HighlightText;
	}
	:is(${style("list")}, ${style("cards")}) > [data-hz-part=options] > [data-hz-part=option][data-disabled] > ${box},
	${checkbox}[data-disabled] > button[data-hz-part=control] > [data-hz-part=box] { border-color: GrayText; }
}

[data-hz=slider] { user-select: none; }
/* The track's margins make room for the thumb, which is taller: nothing hangs outside the slider's
   box. A touch on the track still scrolls the page up and down; along the track it drags. */
[data-hz=slider] > [data-hz-part=track] {
	position: relative; margin-block: calc((var(--hz-space-5) - var(--hz-space-1_5)) / 2); touch-action: pan-y;
}
[data-hz=slider] > [data-hz-part=track] > [data-hz-part=fill] {
	position: absolute; inset-block: 0; inset-inline-start: 0; inline-size: var(--hz-slider-at); pointer-events: none;
}
/* A live reading (\`level\`) takes the fill's place: quiet until it reaches the thumb, then the success ink. */
[data-hz=slider][data-metered] > [data-hz-part=track] > [data-hz-part=fill] { display: none; }
[data-hz=slider] > [data-hz-part=track] > [data-hz-part=level] {
	position: absolute; inset-block: 0; inset-inline-start: 0; inline-size: var(--hz-slider-level, 0%); pointer-events: none;
	opacity: 0.5; transition: inline-size var(--hz-duration-micro) linear, background-color var(--hz-duration-micro) var(--hz-ease-out);
}
[data-hz=slider][data-passing] > [data-hz-part=track] > [data-hz-part=level] { background-color: var(--hz-color-success); opacity: 1; }
[data-hz=slider] > [data-hz-part=track] > [data-hz-part=thumb] {
	position: absolute; top: 50%; inset-inline-start: var(--hz-slider-at); translate: -50% -50%;
	cursor: grab; outline: none; touch-action: none;
	transition: scale var(--hz-duration-fast) var(--hz-ease-out), box-shadow var(--hz-duration-fast) var(--hz-ease-out);
}
[data-hz=slider] > [data-hz-part=track] > [data-hz-part=thumb]:focus-visible {
	border-color: var(--hz-color-focus-ring); box-shadow: var(--hz-shadow-sm), ${halo};
	outline: 2px solid transparent; outline-offset: 2px;
}
[data-hz=slider][data-dragging] > [data-hz-part=track] > [data-hz-part=thumb] { scale: 1.1; cursor: grabbing; box-shadow: var(--hz-shadow-md); }
[data-hz=slider][data-disabled] > [data-hz-part=track] > [data-hz-part=thumb] { cursor: default; }
@media (prefers-reduced-motion: reduce) {
	[data-hz=slider] > [data-hz-part=track] > :is([data-hz-part=thumb], [data-hz-part=level]) { transition: none; }
}
@media (forced-colors: active) {
	[data-hz=slider] > [data-hz-part=track] { border: 1px solid ButtonText; }
	[data-hz=slider] > [data-hz-part=track] > :is([data-hz-part=fill], [data-hz-part=level]) { background-color: Highlight; opacity: 1; }
	[data-hz=slider] > [data-hz-part=track] > [data-hz-part=thumb] { background-color: ButtonText; border-color: ButtonText; }
}
/* Touch: a chip, a swatch and the slider's thumb take presses in a 44px area. Inside the isolated
   options row the area sits under the options themselves, so a neighbour's own box always wins. */
@media (pointer: coarse) {
	:is(${style("chips")}, ${style("swatches")}) > [data-hz-part=options] { isolation: isolate; }
	:is(${optionOf("chips")}, ${optionOf("swatches")}) { position: relative; }
	:is(${optionOf("chips")}, ${optionOf("swatches")})::after { ${hitArea} z-index: -1; }
	[data-hz=slider] > [data-hz-part=track] > [data-hz-part=thumb]::after { ${hitArea} }
}

[data-hz=button] > [data-hz-part=remove] > svg { display: block; width: 100%; height: 100%; }
[data-hz=button] > [data-hz-part=trailingIcon] { display: block; }
[data-hz=button][data-variant=filter] { max-width: 100%; align-items: stretch; }
[data-hz=button][data-variant=filter] > :is([data-hz-part=detail], [data-hz-part=label]) { align-self: center; }
[data-hz=button][data-variant=filter] > [data-hz-part=remove] {
	display: flex; align-items: center; justify-content: center; align-self: stretch;
	width: var(--hz-space-10); height: auto; margin-inline-start: var(--hz-space-1_5);
	border-inline-start: 1px solid var(--hz-color-border);
	border-start-end-radius: calc(var(--hz-radius-lg) - 1px); border-end-end-radius: calc(var(--hz-radius-lg) - 1px);
}
[data-hz=button][data-variant=filter] > [data-hz-part=remove] > svg { width: var(--hz-space-3); height: var(--hz-space-3); }
@media (width >= 48rem) {
	[data-hz=button][data-variant=filter] > [data-hz-part=remove] { width: var(--hz-space-7); }
}
[data-hz=button]:not([data-disabled]) > [data-hz-part=remove]:hover { color: var(--hz-color-fg); background-color: var(--hz-color-secondary-hover); }
`

const installed = new WeakSet<Document>()

/** Adds the choice controls' renderer stylesheet to `document` once. */
export const ensureChoiceStyles = (document: Document) => {
	if (installed.has(document)) return
	installed.add(document)
	const sheet = document.createElement("style")
	sheet.dataset.hzRenderer = "choices"
	sheet.textContent = css
	document.head.append(sheet)
}
