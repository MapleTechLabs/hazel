/**
 * What `ts:chart`'s renderer owns and its recipe cannot say: the grid of plot and axes, positions in
 * percent space, the plot heights per kind and size, tone colours on marks, and the phone breakpoint
 * (`max-md`) that thins the x labels. Typography, the legend and the tooltip surface are the recipe's.
 */
import type { ChartTone } from "../../../../vocabulary/content.ts"
import { ensureSheet } from "../../list/runtime.ts"

/** Each tone's colour token (`chart-*`, theme.css `--chart-*`); the intents take the nearest hue. */
const tones = {
	series1: "series-1",
	series2: "series-2",
	series3: "series-3",
	neutral: "neutral",
	new: "new",
	expansion: "expansion",
	contraction: "contraction",
	churn: "churn",
	accent: "series-1",
	success: "new",
	warning: "contraction",
	danger: "churn",
} satisfies Record<ChartTone, string>

/** A chart colour token by its name (`series-1`, `grid`). */
export const toneOf = (name: string) => `var(--ts-color-chart-${name})`

const toneRules = Object.entries(tones)
	.map(([tone, name]) => `[data-ts="chart"] [data-tone="${tone}"] { --ts-chart-tone: ${toneOf(name)}; }`)
	.join("\n")

const SMALL = '[data-kind="sparkline"], [data-kind="barSparkline"], [data-kind="distribution"]'

const css = `
[data-ts="chart"] {
	--ts-chart-height: calc(var(--ts-space-4) * 13);
	--ts-chart-grid: ${toneOf("grid")};
	--ts-chart-net: ${toneOf("net")};
	display: grid;
	grid-template-columns: var(--ts-space-12) minmax(0, 1fr) auto;
	grid-template-areas: "legend legend legend" "y plot end" ". x .";
	min-width: 0;
}
[data-ts="chart"]:is([data-kind="bar"], [data-kind="stackedBar"]) { --ts-chart-height: calc(var(--ts-space-14) * 4); }
/* No legend above: room for the top y tick, which is centred on the plot's top edge. */
[data-ts="chart"]:not([data-legend]):not(${SMALL}) { padding-top: var(--ts-space-2); }
/* small h-32, medium h-44 (billing's MRR), large h-72. */
[data-ts="chart"][data-size="small"] { --ts-chart-height: calc(var(--ts-space-16) * 2); }
[data-ts="chart"][data-size="medium"] { --ts-chart-height: calc(var(--ts-space-11) * 4); }
[data-ts="chart"][data-size="large"] { --ts-chart-height: calc(var(--ts-space-24) * 3); }
[data-ts="chart"] > [data-ts-part="legend"] { grid-area: legend; margin-block-start: 0; margin-inline: 0; padding: 0; list-style: none; }
[data-ts="chart"]:not([data-legend]) > [data-ts-part="legend"] { display: none; }
[data-ts="chart"] [data-ts-part="swatch"] { flex: none; background: var(--ts-chart-tone); }
[data-ts="chart"] [data-ts-part="swatch"][data-mark="square"] {
	width: var(--ts-space-2-5); height: var(--ts-space-2-5); border-radius: var(--ts-radius-xs);
}
[data-ts="chart"] [data-ts-part="swatch"][data-mark="dot"] {
	width: var(--ts-space-2); height: var(--ts-space-2); border-radius: var(--ts-radius-full);
}
[data-ts="chart"] [data-ts-part="swatch"][data-mark="line"] {
	width: var(--ts-space-3); height: var(--ts-space-0-5); border-radius: var(--ts-radius-full);
}
[data-ts="chart"] [data-ts-part="swatch"][data-net] { background: var(--ts-chart-net); }

[data-ts="chart"] > [data-ts-part="plot"] { grid-area: plot; position: relative; min-width: 0; height: var(--ts-chart-height); }
[data-ts="chart"] > [data-ts-part="axis"] { position: relative; }
[data-ts="chart"] > [data-ts-part="axis"][data-axis="y"] { grid-area: y; }
[data-ts="chart"] > [data-ts-part="axis"][data-axis="x"] { grid-area: x; height: var(--ts-space-6); }
[data-ts="chart"] > [data-ts-part="axis"][data-axis="end"] { grid-area: end; width: calc(var(--ts-space-16) * 2); }
[data-ts="chart"] > [data-ts-part="axis"][data-axis="end"]:empty { display: none; }
[data-ts="chart"] [data-ts-part="tick"] { position: absolute; white-space: nowrap; }
[data-ts="chart"] [data-axis="y"] > [data-ts-part="tick"] { right: var(--ts-space-2); translate: 0 -50%; }
/* An end label fills its column: a long name gives way with an ellipsis, the number never does. */
[data-ts="chart"] [data-axis="end"] > [data-ts-part="tick"] {
	left: var(--ts-space-2); right: 0; display: flex; gap: var(--ts-space-1); translate: 0 -50%;
}
[data-ts="chart"] [data-axis="end"] [data-ts-part="tickLabel"] { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
[data-ts="chart"] [data-axis="end"] [data-ts-part="tickValue"] { flex: none; color: var(--ts-color-fg); }
[data-ts="chart"] [data-axis="x"] > [data-ts-part="tick"] { top: var(--ts-space-1-5); translate: -50% 0; }
[data-ts="chart"] [data-axis="x"] > [data-ts-part="tick"][data-edge="start"] { translate: 0 0; }
[data-ts="chart"] [data-axis="x"] > [data-ts-part="tick"][data-edge="end"] { translate: -100% 0; }
[data-ts="chart"] [data-axis="x"] > [data-ts-part="tick"][data-active] { color: var(--ts-color-fg); font-weight: var(--ts-weight-strong); }
@media (width < 48rem) {
	/* A phone keeps the first, middle and last of a long axis (and the hovered one), and gives the plot the end labels' room. */
	[data-ts="chart"] [data-axis="x"] > [data-ts-part="tick"][data-thin]:not([data-active]) { display: none; }
	[data-ts="chart"] [data-axis="x"] > [data-ts-part="tick"][data-first] { translate: 0 0; }
	[data-ts="chart"] [data-axis="x"] > [data-ts-part="tick"][data-last] { translate: -100% 0; }
	[data-ts="chart"] > [data-ts-part="axis"][data-axis="end"] { display: none; }
}

[data-ts="chart"] [data-ts-part="layer"] { position: absolute; inset: 0; pointer-events: none; }
[data-ts="chart"] [data-ts-part="gridline"] { position: absolute; inset-inline: 0; border-top: 1px solid var(--ts-chart-grid); }
[data-ts="chart"] [data-ts-part="gridline"][data-zero] { border-top-color: color-mix(in oklab, var(--ts-color-fg-2) 50%, transparent); }
[data-ts="chart"] [data-ts-part="band"] { position: absolute; inset-block: 0; background: color-mix(in oklab, var(--ts-color-fg) 5%, transparent); }
[data-ts="chart"] [data-ts-part="segment"] { position: absolute; background: var(--ts-chart-tone); }
[data-ts="chart"] [data-ts-part="segment"][data-cap="up"] { border-start-start-radius: var(--ts-radius-sm); border-start-end-radius: var(--ts-radius-sm); }
[data-ts="chart"] [data-ts-part="segment"][data-cap="down"] { border-end-start-radius: var(--ts-radius-sm); border-end-end-radius: var(--ts-radius-sm); }
[data-ts="chart"] svg[data-ts-part="layer"] { width: 100%; height: 100%; overflow: visible; }
[data-ts="chart"] [data-ts-part="line"] { fill: none; stroke: var(--ts-chart-tone); }
[data-ts="chart"] [data-ts-part="line"][data-net] { stroke: var(--ts-chart-net); }
[data-ts="chart"] [data-ts-part="area"] { stroke: none; fill: color-mix(in oklab, var(--ts-chart-tone) 12%, transparent); }
[data-ts="chart"] [data-ts-part="crosshair"] {
	position: absolute; inset-block: 0; pointer-events: none;
	border-left: 1px solid color-mix(in oklab, var(--ts-color-fg-2) 60%, transparent);
}
[data-ts="chart"] [data-ts-part="dot"] {
	position: absolute; z-index: 2; pointer-events: none; translate: -50% -50%;
	width: var(--ts-space-2-5); height: var(--ts-space-2-5); border-radius: var(--ts-radius-full);
	background: var(--ts-chart-tone); box-shadow: 0 0 0 2px var(--ts-cutout, var(--ts-color-bg));
}
[data-ts="chart"] [data-ts-part="dot"][data-net] {
	width: var(--ts-space-2); height: var(--ts-space-2); background: var(--ts-chart-net); box-shadow: none;
}
[data-ts="chart"] [data-ts-part="tooltip"] {
	position: absolute; top: var(--ts-space-2); z-index: 10; pointer-events: none;
	min-width: calc(var(--ts-space-10) * 4);
}
[data-ts="chart"] [data-ts-part="tooltip"][hidden] { display: none; }
[data-ts="chart"] [data-ts-part="tooltipRows"] {
	display: grid; grid-template-columns: auto 1fr auto; align-items: center;
	column-gap: var(--ts-space-2-5); row-gap: var(--ts-space-1-5);
}
[data-ts="chart"] [data-ts-part="tooltipRow"] { display: contents; }
[data-ts="chart"] [data-ts-part="tooltipValue"] { text-align: right; }
[data-ts="chart"] [data-ts-part="tooltipRule"] {
	grid-column: 1 / -1; margin-block: var(--ts-space-0-5); border-top: 1px solid var(--ts-color-border);
}
[data-ts="chart"] [data-ts-part="tooltipRow"][data-total] > [data-ts-part="tooltipLabel"] {
	color: var(--ts-color-fg); font-weight: var(--ts-weight-strong);
}

/* The small kinds (W2b): the plot alone, no axes or legend; each kind sets the plot's box. */
[data-ts="chart"]:is(${SMALL}) { display: flex; flex-direction: column; }
[data-ts="chart"]:is(${SMALL}) > :is([data-ts-part="axis"], [data-ts-part="legend"]) { display: none; }
/* A sparkline: today's \`sm\` (h-6 w-20, inline) and \`md\` (h-8 w-30, cards), shrinking in a tile. */
[data-ts="chart"][data-kind="sparkline"] {
	--ts-chart-height: var(--ts-space-6); width: var(--ts-space-20); flex: none;
}
[data-ts="chart"][data-kind="sparkline"][data-size="large"] {
	--ts-chart-height: var(--ts-space-8); width: calc(var(--ts-space-10) * 3); flex: 0 1 auto; min-width: 0;
}
[data-ts="chart"] svg[data-ts-part="spark"] { display: block; width: 100%; height: 100%; overflow: visible; }
[data-ts="chart"] [data-ts-part="endDot"] { fill: var(--ts-chart-tone); }
/* The evidence bars (\`evidenceBars\`): h-16 by default, the signals preview's h-24 at large. */
[data-ts="chart"][data-kind="barSparkline"] { --ts-chart-height: var(--ts-space-16); width: 100%; }
[data-ts="chart"][data-kind="barSparkline"][data-size="small"] { --ts-chart-height: var(--ts-space-8); }
[data-ts="chart"][data-kind="barSparkline"][data-size="large"] { --ts-chart-height: var(--ts-space-24); }
[data-ts="chart"][data-kind="barSparkline"] > [data-ts-part="plot"] { display: flex; align-items: flex-end; gap: var(--ts-space-px); }
[data-ts="chart"] [data-ts-part="bar"] {
	display: block; min-height: var(--ts-space-px); background: var(--ts-chart-tone);
	border-start-start-radius: var(--ts-radius-xs); border-start-end-radius: var(--ts-radius-xs);
}
[data-ts="chart"] [data-ts-part="bar"][data-rest] { background: color-mix(in oklab, ${toneOf("neutral")} 60%, transparent); }
[data-ts="chart"] [data-ts-part="baseline"] {
	position: absolute; inset-inline: 0; pointer-events: none; border-top: 1px dashed var(--ts-color-fg-2);
}
/* The 100% bar (\`distributionBar\`): h-2.5, rounded, on the secondary fill. */
[data-ts="chart"][data-kind="distribution"] { --ts-chart-height: var(--ts-space-2-5); width: 100%; }
[data-ts="chart"][data-kind="distribution"][data-size="small"] { --ts-chart-height: var(--ts-space-1-5); }
[data-ts="chart"][data-kind="distribution"][data-size="large"] { --ts-chart-height: var(--ts-space-3); }
[data-ts="chart"][data-kind="distribution"] > [data-ts-part="plot"] {
	display: flex; gap: var(--ts-space-0-5); overflow: hidden;
	border-radius: var(--ts-radius-full); background: var(--ts-color-secondary);
}
[data-ts="chart"] [data-ts-part="share"] { display: block; height: 100%; background: var(--ts-chart-tone); }
[data-ts="chart"] [data-ts-part="share"]:first-child { border-start-start-radius: var(--ts-radius-full); border-end-start-radius: var(--ts-radius-full); }
[data-ts="chart"] [data-ts-part="share"]:last-child { border-start-end-radius: var(--ts-radius-full); border-end-end-radius: var(--ts-radius-full); }

/* Loading: the plot's skeleton alone, today's \`skeleton(h, "h-32 w-full rounded-lg")\`. */
[data-ts="chart"] > [data-ts-part="skeleton"] { display: none; grid-column: 1 / -1; height: var(--ts-chart-height); }
[data-ts="chart"][data-loading] > [data-ts-part="skeleton"] { display: block; }
[data-ts="chart"][data-loading] > :not([data-ts-part="skeleton"]) { display: none; }
${toneRules}
`

export const ensureChartStyles = (document: Document) => ensureSheet(document, "chart", css)
