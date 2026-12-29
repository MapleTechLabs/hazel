/**
 * The page-level wait (`ts:progress` `spinner`): a 3×3 grid of dots a wave crosses corner to corner,
 * over a caption a soft highlight sweeps through. Calmer and more of the product's own than a turning
 * ring, which stays the inline wait (buttons, toasts, rows). No `primitive` export, so the registry
 * glob skips this file.
 */

// HAZEL-GAP(motion-wave): the wave and the caption's sweep are renderer CSS, not named motions.
const css = `
@keyframes ts-wave-dot {
	0%, 100% { opacity: 0.16; transform: scale(0.72); }
	35% { opacity: 0.9; transform: scale(1); }
	70% { opacity: 0.16; transform: scale(0.72); }
}
@keyframes ts-wave-sweep { from { background-position: 100% 0; } to { background-position: -100% 0; } }
[data-ts-wave] {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	grid-template-rows: repeat(3, 1fr);
	gap: 18%;
	width: 100%;
	height: 100%;
	color: var(--ts-color-fg);
}
[data-ts-wave] > i {
	display: block;
	border-radius: var(--ts-radius-full);
	background: currentColor;
	opacity: 0.16;
	transform: scale(0.72);
	animation: ts-wave-dot 1.4s var(--ts-easing-inOutCubic) infinite both;
	animation-delay: calc(var(--ts-wave-step) * 110ms);
}
[data-ts="progress"][data-style="spinner"] > [data-ts-part="label"] {
	color: transparent;
	background-image: linear-gradient(
		90deg,
		var(--ts-color-muted-fg) 0%,
		var(--ts-color-muted-fg) 40%,
		var(--ts-color-fg) 50%,
		var(--ts-color-muted-fg) 60%,
		var(--ts-color-muted-fg) 100%
	);
	background-size: 200% 100%;
	-webkit-background-clip: text;
	background-clip: text;
	animation: ts-wave-sweep 2.2s linear infinite;
}
@media (prefers-reduced-motion: reduce) {
	[data-ts-wave] > i { animation-duration: 3s; }
	[data-ts="progress"][data-style="spinner"] > [data-ts-part="label"] {
		animation: none;
		color: var(--ts-color-muted-fg);
		background-image: none;
	}
}
`

const installed = new WeakSet<Document>()

/** Fills `host` with the wave grid (its size and ink are the host's). */
export const wave = (document: Document, host: HTMLElement) => {
	if (!installed.has(document)) {
		installed.add(document)
		const style = document.createElement("style")
		style.dataset.tsWave = ""
		style.textContent = css
		;(document.head ?? document.documentElement).append(style)
	}
	const grid = document.createElement("span")
	grid.dataset.tsWave = ""
	grid.setAttribute("aria-hidden", "true")
	for (let row = 0; row < 3; row++)
		for (let column = 0; column < 3; column++) {
			const dot = document.createElement("i")
			// The wave runs from the top-left corner to the bottom-right, one diagonal at a time.
			dot.style.setProperty("--ts-wave-step", String(row + column))
			grid.append(dot)
		}
	host.replaceChildren(grid)
}
