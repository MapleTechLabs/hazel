/**
 * What the layout and content renderers own and a recipe cannot say (`rendererFeatures`): the standalone
 * icon size, the seeded dither under an initial, the kit's squircle corners, absolute marks and the pair
 * layout, outer cut-out rings and the surface they cut from, per-tile states of the people strip, the
 * grid's tracks, slot order and hover in banners and code blocks, balanced titles, the markdown marks a
 * recipe has no word for (underline, the quote's bar), and the syntax inks. Tokens only, except the
 * dither's white initial, which is today's literal.
 */
const css = `
:where([data-ts="icon"], [data-ts="icon"] > svg) { display: block; width: 100%; height: 100%; }

/* A root primitive takes the page's ink, as the app's body gives every island. */
:where([data-ts]:not([data-ts] *)) { color: var(--ts-color-fg); }

:where(:not([data-ts-slot], [data-ts-part]) > [data-ts=icon]) {
	width: var(--ts-space-5);
	height: var(--ts-space-5);
	flex-shrink: 0;
}
@media (width >= 48rem) {
	:where(:not([data-ts-slot], [data-ts-part]) > [data-ts=icon]) {
		width: var(--ts-space-4);
		height: var(--ts-space-4);
	}
}

/* A centred or wrapping title never leaves one word on its last line. */
[data-ts=heading],
[data-ts=emptyState] > :is([data-ts-part=title], [data-ts-part=description]) { text-wrap: balance; }
/* An overlay's title balances too; its prose, and every paragraph of text, avoids a lone last word
   (\`pretty\` only reflows the last lines, so a long message costs nothing). */
:is([data-ts=dialog], [data-ts=toast], [data-ts=banner]) [data-ts-part=title] { text-wrap: balance; }
:is([data-ts=dialog], [data-ts=toast], [data-ts=banner]) [data-ts-part=description],
[data-ts=richText], [data-ts=text] { text-wrap: pretty; }

[data-ts=text][data-role=kbd] {
	min-width: var(--ts-space-5-5);
	border-bottom-color: var(--ts-color-border-hover);
	user-select: none;
}

/* The kit's status dot (\`statusLine\`): 6px, \`gap-1.5\`, in the tone's fill (\`status-dot.ts\` \`TONE\`). */
[data-ts=text][data-dot] { display: inline-flex; align-items: center; gap: var(--ts-space-1-5); white-space: nowrap; }
[data-ts=text][data-dot]::before {
	content: ""; flex-shrink: 0; width: var(--ts-space-1-5); height: var(--ts-space-1-5);
	border-radius: var(--ts-radius-full); background: var(--ts-color-muted-fg);
}
[data-ts=text][data-dot][data-tone=success]::before { background: var(--ts-color-success); }
[data-ts=text][data-dot][data-tone=warning]::before { background: var(--ts-color-warning-mark); }
[data-ts=text][data-dot][data-tone=danger]::before { background: var(--ts-color-danger); }
[data-ts=text][data-dot][data-tone=info]::before { background: var(--ts-color-info-subtle-fg); }
[data-ts=text][data-dot][data-tone=accent]::before { background: var(--ts-color-primary); }

/* \`regularOnly\` (\`p5-adaptive\`): the recipe hides it on a phone; from the regular size class it shows
   again in its own display, which a text recipe never names (a run is inline, a key cap and a dot inline-flex). */
@media (width < 48rem) { [data-ts=text][data-regular-only][data-regular-only] { display: none; } }
@media (width >= 48rem) {
	[data-ts=text][data-regular-only][data-regular-only] { display: inline; }
	[data-ts=text][data-regular-only]:is([data-role=kbd], [data-dot]) { display: inline-flex; }
	[data-ts=text][data-regular-only][data-clamp] { display: -webkit-box; }
}

:where([data-ts=avatar]) { position: relative; }
[data-ts=avatar][data-seeded] { container-type: size; }
[data-ts=avatar]:is([data-size=medium], [data-size=large], [data-size=xlarge]):not([data-corners]),
[data-ts=avatar]:is([data-size=medium], [data-size=large], [data-size=xlarge]):not([data-corners]) > :is([data-ts-part=image], [data-ts-part=dither]),
[data-ts=avatarStack][data-layout=pair] > [data-ts=avatar],
[data-ts=avatarStack][data-layout=pair] > [data-ts=avatar] > :is([data-ts-part=image], [data-ts-part=dither]),
[data-ts=peopleStrip] [data-ts-part=avatar],
[data-ts=peopleStrip] [data-ts-part=avatar] > :is([data-ts-part=image], [data-ts-part=dither]) {
	corner-shape: squircle;
}
/* "Unassigned" (\`placeholder\`): a dashed ring around a 12px user glyph. */
[data-ts=avatar][data-placeholder] { border-style: dashed; }
/* \`speaking\`: a ring off the avatar's edge that takes no space. It comes in at once and leaves
   slowly after a short hold, so the gaps between words do not make it flicker. */
[data-ts=avatar] {
	outline: 2px solid transparent;
	outline-offset: 2px;
	transition: outline-color var(--ts-duration-slow) ease-out var(--ts-duration-fast);
}
[data-ts=avatar][data-speaking] {
	outline-color: var(--ts-color-success);
	transition: outline-color var(--ts-duration-fast) ease-out;
}
/* Reduced motion: no fade, the hold stays (it is what stops the flicker). */
@media (prefers-reduced-motion: reduce) {
	[data-ts=avatar], [data-ts=avatar][data-speaking] { transition-duration: 0s; }
}
[data-ts=avatar][data-placeholder] > [data-ts-part=initials] { width: var(--ts-space-3); height: var(--ts-space-3); }
/* The dot's edge, and the hollow of an offline one, are cut from the surface under the avatar
   (\`--ts-cutout\`, below); the recipe's \`bg\` is the page's. */
[data-ts=avatar][data-presence] > [data-ts-part=presence] { border-color: var(--ts-cutout, var(--ts-color-bg)); }
[data-ts=avatar][data-presence=offline] > [data-ts-part=presence]:not([hidden]) {
	background-color: var(--ts-cutout, var(--ts-color-bg));
}
/* A 40pt row avatar's dot is today's \`presenceDot\` \`xs\`: 10px, cut out by a 2px outer ring (\`ring-2 ring-bg\`). */
[data-ts=avatar][data-size=medium] > [data-ts-part=presence] {
	border-width: 0;
	box-shadow: 0 0 0 2px var(--ts-cutout, var(--ts-color-bg));
}
[data-ts=avatar][data-size=medium][data-presence=offline] > [data-ts-part=presence] {
	box-shadow: 0 0 0 2px var(--ts-cutout, var(--ts-color-bg)), inset 0 0 0 2px var(--ts-color-presence-offline);
}
/* A loaded picture covers the avatar alone (\`showsPicture\`). */
[data-pictured] > :is([data-ts-part=dither], [data-ts-part=initials]) { visibility: hidden; }
[data-ts-part=dither] {
	position: absolute;
	inset: 0;
	overflow: hidden;
	border-radius: inherit;
}
[data-ts-part=dither] > [data-ts-part=ditherFill] { position: absolute; inset: 0; overflow: hidden; }
[data-ts-part=ditherFill] > svg { position: absolute; inset: 0; width: 100%; height: 100%; }
[data-ts=avatar][data-seeded] > [data-ts-part=initials],
[data-ts=peopleStrip] [data-seeded] > [data-ts-part=initials] {
	position: relative;
	color: white;
	font-weight: var(--ts-weight-semibold);
	font-size: 46cqw;
	line-height: 1;
	text-box: trim-both cap alphabetic;
}

/* A stacked avatar's ring, over the recipe's \`bg\`: the surface the stack sits on. */
[data-ts=avatarStack]:not([data-layout=pair]) > [data-ts] {
	box-shadow: inset 0 0 0 1px var(--ts-cutout, var(--ts-color-bg));
}
[data-ts=avatarStack][data-layout=pair] {
	position: relative;
	display: block;
	width: var(--ts-space-10);
	height: var(--ts-space-10);
}
[data-ts=avatarStack][data-layout=pair] > [data-ts=avatar] {
	position: absolute;
	width: var(--ts-space-7);
	height: var(--ts-space-7);
	margin: 0;
	border-radius: var(--ts-radius-xl);
	box-shadow: 0 0 0 2px var(--ts-cutout, var(--ts-color-bg));
}
[data-ts=avatarStack][data-layout=pair] > [data-ts=avatar] > [data-ts-part=image] {
	width: 100%;
	height: 100%;
	border-radius: inherit;
}
[data-ts=avatarStack][data-layout=pair] > [data-ts-part=overflow] + [data-ts=avatar] { top: 0; left: 0; }
[data-ts=avatarStack][data-layout=pair] > [data-ts-part=overflow] + [data-ts=avatar] + [data-ts=avatar] {
	right: 0;
	bottom: 0;
}
[data-ts=avatarStack][data-layout=pair] > [data-ts-part=overflow] { display: none; }

/* A banner's \`actions\` slot mounts before its children; it reads after them, as the kit's. */
[data-ts=banner] > [data-ts-part=content] > [data-ts-slot=actions] { order: 1; }
[data-ts=banner] > [data-ts-part=content] > [data-ts-slot=actions]:empty { display: none; }
[data-ts=banner] > [data-ts-part=dismiss] { cursor: pointer; }
@media (hover: hover) {
	[data-ts=banner] > [data-ts-part=dismiss]:hover { opacity: 1; }
}
[data-ts=banner] > [data-ts-part=dismiss]:focus-visible {
	opacity: 1;
	outline: 2px solid var(--ts-color-ring);
	outline-offset: 1px;
}
/* A bar's fill-less action takes the band's ink (a ghost button's \`fg\` is black on the accent band),
   and washes in it where the button's own hover would paint grey. A filled one keeps its own ink. */
[data-ts=banner][data-style=bar] [data-ts-slot=actions] [data-ts=button]:is([data-variant=ghost], [data-variant=quiet]) {
	color: inherit;
}
[data-ts=banner][data-style=bar] [data-ts-slot=actions] [data-ts=button]:is([data-variant=ghost], [data-variant=quiet]):active {
	background-color: color-mix(in oklab, currentColor 15%, transparent);
}
@media (hover: hover) {
	[data-ts=banner][data-style=bar] [data-ts-slot=actions] [data-ts=button]:is([data-variant=ghost], [data-variant=quiet]):hover {
		background-color: color-mix(in oklab, currentColor 15%, transparent);
	}
}

/* \`ts:codeBlock\`: the code keeps the part's mono step, not the browser's; \`wrap\` breaks long lines. */
[data-ts=codeBlock] > [data-ts-part=code] > code { font: inherit; }
[data-ts=codeBlock] > [data-ts-part=code] { white-space: pre; }
[data-ts=codeBlock][data-wrap] > [data-ts-part=code] { white-space: pre-wrap; overflow-wrap: anywhere; }
[data-ts=codeBlock] > [data-ts-part=header] > [data-ts-part=copy] { cursor: pointer; }
@media (hover: hover) {
	[data-ts=codeBlock] > [data-ts-part=header] > [data-ts-part=copy]:hover {
		background-color: var(--ts-color-fg-tint-hover);
	}
}
[data-ts=codeBlock] > [data-ts-part=header] > [data-ts-part=copy]:focus-visible {
	outline: 2px solid var(--ts-color-ring);
	outline-offset: 1px;
}
[data-ts=codeBlock] [data-ts-part=copy][data-copied] > [data-ts-part=copyIcon] { color: var(--ts-color-success); }

/* \`ts:richText\` reads as a message's markdown does (\`chat/styles.ts\`): a link is underlined (its
   ink alone is too close to the body's), a quote hangs from the accent bar, and inline code keeps the
   part's mono step, not the browser's. */
[data-ts=richText] [data-ts-part=mention],
[data-ts=richText] [data-ts-part=link] { cursor: pointer; }
[data-ts=richText] [data-ts-part=link] { text-decoration: underline; }
[data-ts=richText] [data-ts-part=code] > code { font: inherit; }
[data-ts=richText] > [data-ts-part=quote] { position: relative; }
[data-ts=richText] > [data-ts-part=quote]::before {
	content: "";
	position: absolute;
	inset-block: 0;
	left: 0;
	width: var(--ts-space-1);
	border-radius: var(--ts-radius-xs);
	background-color: var(--ts-color-primary);
}

/* A richText code block (\`markdown-view.ts\`): the tools over the well's corner, the copy chip shown
   while the block is hovered or focused, and always where no pointer hovers; a right gutter for them
   from regular, the code under the language on compact. */
[data-ts=richText] > [data-ts-part=codeFrame] { position: relative; }
[data-ts=richText] > [data-ts-part=codeFrame] > [data-ts-part=codeTools] {
	position: absolute;
	top: var(--ts-space-2);
	right: var(--ts-space-2);
	z-index: 1;
}
[data-ts=richText] [data-ts-part=codeBlock] { overflow-x: auto; white-space: pre-wrap; }
[data-ts=richText] [data-ts-part=codeBlock] > code { font: inherit; }
[data-ts=richText] [data-ts-part=codeBlock][data-named] { padding-top: var(--ts-space-10); }
[data-ts=richText] [data-ts-part=codeBlock][data-collapsed] { max-height: calc(4 * var(--ts-space-20)); overflow: hidden; }
@media (width >= 48rem) {
	[data-ts=richText] [data-ts-part=codeBlock],
	[data-ts=richText] [data-ts-part=codeBlock][data-named] {
		padding-top: var(--ts-space-4);
		padding-inline-end: var(--ts-space-24);
	}
}
[data-ts=richText] [data-ts-part=codeCopy] { cursor: pointer; transition-property: opacity, background-color; }
[data-ts=richText] [data-ts-part=codeFrame]:hover [data-ts-part=codeCopy],
[data-ts=richText] [data-ts-part=codeCopy]:focus-visible { opacity: 1; }
@media (hover: hover) {
	[data-ts=richText] [data-ts-part=codeCopy]:hover { background-color: var(--ts-color-fg-tint-hover); }
}
@media (hover: none) {
	[data-ts=richText] [data-ts-part=codeCopy] { opacity: 1; }
}
[data-ts=richText] [data-ts-part=codeCopy]:focus-visible {
	outline: 2px solid var(--ts-color-ring);
	outline-offset: 1px;
}

/* Prism's ink groups (\`code.ts\`). */
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=comment] { color: var(--ts-color-syntax-comment); }
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=punctuation] { color: var(--ts-color-syntax-punctuation); }
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=constant] { color: var(--ts-color-syntax-constant); }
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=string] { color: var(--ts-color-syntax-string); }
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=operator] { color: var(--ts-color-syntax-operator); }
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=keyword] { color: var(--ts-color-syntax-keyword); }
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=function] { color: var(--ts-color-syntax-function); }
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=variable] { color: var(--ts-color-syntax-variable); }
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=comment] { font-style: italic; }
:is([data-ts=codeBlock], [data-ts=richText]) [data-syntax=namespace] { opacity: 0.7; }
:is([data-ts=codeBlock], [data-ts=richText]) [data-bold] { font-weight: var(--ts-weight-bold); }
:is([data-ts=codeBlock], [data-ts=richText]) [data-italic] { font-style: italic; }

/* \`ts:grid\`: one column on compact; \`columns\` equal tracks from regular, \`auto\` as many 16rem as fit. */
[data-ts=grid] { display: grid; grid-template-columns: minmax(0, 1fr); }
@media (width >= 48rem) {
	[data-ts=grid] {
		grid-template-columns: repeat(auto-fill, minmax(min(100%, calc(4 * var(--ts-space-16))), 1fr));
	}
	[data-ts=grid][data-columns="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	[data-ts=grid][data-columns="3"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
	[data-ts=grid][data-columns="4"] { grid-template-columns: repeat(4, minmax(0, 1fr)); }
	[data-ts=grid][data-columns=aside] { grid-template-columns: minmax(0, 1fr); }
}
/* \`compact\` \`2\` or \`4\`: that many columns below the regular size class, where \`columns\` does not apply. */
@media (width < 48rem) {
	[data-ts=grid][data-compact="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	[data-ts=grid][data-compact="4"] { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
/* \`aside\`: the main column and a 20rem side column from \`lg\`, the side column at its content's height. */
@media (width >= 64rem) {
	[data-ts=grid][data-columns=aside] { grid-template-columns: minmax(0, 1fr) calc(5 * var(--ts-space-16)); }
	[data-ts=grid][data-columns=aside] > :nth-child(2) { align-self: start; }
}

[data-ts=channelIcon] > :is([data-ts-part=lock], [data-ts-part=partners], [data-ts-part=sync]) {
	position: absolute;
}
/* The marks, presence dots and avatar rings are cut from the surface they sit on
   (\`channel-icon-surface\`): each painted surface sets \`--ts-cutout\`, so the nearest one wins; the
   page (\`bg\`) when none does. A floating primitive's panel is the surface, not its root, which
   also holds the trigger or the region on the page. A popover's panel holds its anchor too, drawn in
   place on the page, so its other children take the panel's colour; first here, so a child that
   paints a surface of its own (a card, a tile) still names that one. */
:where([data-ts=popover] > [data-ts-part=panel] > :not([data-ts-slot=anchor])) { --ts-cutout: var(--ts-color-overlay); }
:where([data-ts=screen]) { --ts-cutout: var(--ts-color-sidebar); }
:where([data-ts=screen]:is([data-surface=page], [data-surface=centered]),
	[data-ts=frame]:is(:not([data-surface]), [data-surface=card], [data-surface=tile], [data-surface=flush])) {
	--ts-cutout: var(--ts-color-bg);
}
:where([data-ts=frame][data-surface=muted]) { --ts-cutout: var(--ts-color-muted); }
:where([data-ts=statTile], [data-ts=composer]) { --ts-cutout: var(--ts-color-surface); }
:where(:is([data-ts=dialog], [data-ts=sheet], [data-ts=menu], [data-ts=contextMenu],
		[data-ts=toast], [data-ts=commandPalette]) > [data-ts-part=panel]) {
	--ts-cutout: var(--ts-color-overlay);
}
:where([data-ts=channelIcon][data-tile]) { --ts-cutout: var(--ts-color-secondary); }
[data-ts=channelIcon] > :is([data-ts-part=lock], [data-ts-part=sync]) {
	background-color: var(--ts-cutout, var(--ts-color-bg));
}
[data-ts=channelIcon] > [data-ts-part=lock] {
	top: calc(-1 * var(--ts-space-1));
	left: calc(-1 * var(--ts-space-1));
}
[data-ts=channelIcon] > :is([data-ts-part=partners], [data-ts-part=sync]) {
	right: calc(-1 * var(--ts-space-1));
	bottom: calc(-1 * var(--ts-space-0-5));
}
[data-ts=channelIcon] > [data-ts-part=partners] > * + * { margin-inline-start: calc(-1 * var(--ts-space-1)); }
[data-ts=channelIcon] > [data-ts-part=partners] > * {
	box-shadow: 0 0 0 1.5px var(--ts-cutout, var(--ts-color-bg));
}
[data-ts=channelIcon][data-partnered] > [data-ts-part=sync] { top: calc(-1 * var(--ts-space-1)); bottom: auto; }
[data-ts=channelIcon] > [data-ts-part=sync][data-provider=discord] > [data-ts-part=syncLogo] {
	width: var(--ts-space-2-5);
	height: var(--ts-space-2-5);
}

[data-ts=peopleStrip] {
	scroll-snap-type: x;
	scrollbar-width: none;
	padding-top: var(--ts-space-4);
	padding-bottom: var(--ts-space-1);
}
[data-ts=peopleStrip] > [data-ts-part=tile] {
	width: var(--ts-space-14);
	scroll-snap-align: start;
	text-decoration: none;
	transition: opacity var(--ts-duration-micro) var(--ts-easing-out);
}
[data-ts=peopleStrip] > [data-ts-part=tile]:active { opacity: 0.6; }
[data-ts=peopleStrip] > [data-ts-part=tile]:focus-visible {
	outline: 2px solid var(--ts-color-ring);
	outline-offset: 2px;
}
[data-ts=peopleStrip] [data-ts-part=avatar] { position: relative; }
[data-ts=peopleStrip] [data-seeded] { container-type: size; }
[data-ts=peopleStrip] [data-ts-part=avatar] > [data-ts-part=image] {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
	border-radius: inherit;
}
[data-ts=peopleStrip] [data-ts-part=presence] {
	position: absolute;
	right: 0;
	bottom: 0;
	transform: translate(25%, 25%);
	box-shadow: 0 0 0 2.5px var(--ts-cutout, var(--ts-color-bg));
}
[data-ts=peopleStrip] [data-ts-part=presence][data-presence=online] {
	background-color: var(--ts-color-presence-online);
}
[data-ts=peopleStrip] [data-ts-part=presence][data-presence=away] {
	background-color: var(--ts-color-presence-away);
}
[data-ts=peopleStrip] [data-ts-part=presence][data-presence=busy] {
	background-color: var(--ts-color-presence-busy);
}
[data-ts=peopleStrip] [data-ts-part=presence][data-presence=offline] {
	background-color: var(--ts-cutout, var(--ts-color-bg));
	box-shadow: 0 0 0 2.5px var(--ts-cutout, var(--ts-color-bg)), inset 0 0 0 2px var(--ts-color-presence-offline);
}
[data-ts=peopleStrip] [data-emphasized] > [data-ts-part=label] {
	color: var(--ts-color-fg);
	font-weight: var(--ts-weight-semibold);
}
@media (prefers-reduced-motion: reduce) {
	[data-ts=peopleStrip] > [data-ts-part=tile] { transition: none; }
}
`

const installed = new WeakSet<Document>()

/** Adds the layout and content renderers' stylesheet to `document` once. */
export const ensureStyles = (document: Document) => {
	if (installed.has(document)) return
	installed.add(document)
	const style = document.createElement("style")
	style.dataset.tsRenderer = "content"
	style.textContent = css
	;(document.head ?? document.documentElement).append(style)
}
