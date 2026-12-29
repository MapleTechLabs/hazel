import { count, flag, option, text, value } from "@mapletechlabs/tessera/vocabulary/spec"
import { Schema } from "effect"
import * as Content from "../content.ts"
import * as O from "../options.ts"
import { none, ids, mention, copyCode, tag, type TagSpec } from "./shared.ts"

export const contentTags = {
	text: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "text",
		props: {
			role: option(O.TextRole, "body"),
			tone: option(O.TextTone, "default"),
			strong: flag,
			numeric: flag,
			truncate: flag,
			// Three lines, then an ellipsis (`pk5-text-clamp`: a company's description).
			clamp: flag,
			// The kit's 6pt status dot before the text, in its tone.
			dot: flag,
			// Drawn only at the regular size class (`p5-adaptive`): a hint a phone has no room for.
			regularOnly: flag,
		},
	}),
	heading: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "text",
		// `size` `large`: the kit's `title` whatever the level (`p4-channel-settings-header`).
		props: { level: option(O.HeadingLevel, "2"), size: option(O.HeadingSize, "auto") },
	}),
	icon: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		// `tint` colours the glyph (a saved view's colour, as `Tab.tint`);
		// `dot` draws a round mark in the icon's box instead of a glyph (a view with no icon).
		props: { name: value(O.IconName), tint: value(O.TabTint), dot: flag },
	}),
	image: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: { src: text, alt: text, width: count, height: count },
		events: { press: none },
	}),
	avatar: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: {
			name: text,
			initials: text,
			src: text,
			presence: option(O.AvatarPresence, "none"),
			size: option(O.AvatarSize, "regular"),
			mark: option(O.ProviderMark, "none"),
			// A logo's square corners, initials on a tint, and "Unassigned" (a dashed
			// ring around a user glyph).
			corners: option(O.AvatarCorners, "auto"),
			tint: option(O.AvatarTint, "none"),
			placeholder: flag,
			// Talking right now (a voice call): a ring around the avatar that takes no space.
			speaking: flag,
		},
		events: { press: none },
	}),
	avatarStack: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "elements",
		// `pair`: a group DM's two avatars, offset diagonally in one avatar's box (`dm-group-avatar`).
		props: { overflow: count, layout: option(O.AvatarStackLayout, "row") },
	}),
	// The kit's `iconTile` (size `md`, 40pt): a glyph on a tinted square leading a row, or with size
	// `fill` a pressable grid cell.
	iconTile: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		// A mark's picture in place of the glyph, and smaller tiles.
		props: {
			name: value(O.IconName),
			tone: option(O.IconTileTone, "neutral"),
			image: text,
			size: option(O.IconTileSize, "regular"),
			// With `press` the tile is a button named by `label` (a grid of custom emojis); without,
			// decoration hidden from assistive technology.
			label: text,
		},
		events: { press: none },
	}),
	badge: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: {
			label: text,
			tone: option(O.BadgeTone, "neutral"),
			appearance: option(O.BadgeStyle, "solid"),
			size: option(O.BadgeSize, "regular"),
			pill: flag,
			// A glyph, a mark's picture or the severity bars before the label; a
			// quieter `detail` run after it; `title` on hover; `truncate` caps a long label.
			icon: value(O.IconName),
			image: text,
			severity: option(O.BadgeSeverity, "none"),
			detail: text,
			title: text,
			truncate: flag,
			// Drawn only at the regular size class (`p5-adaptive`).
			regularOnly: flag,
		},
	}),
	progress: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		// `value` 0 to 1; `indeterminate` when the amount is unknown; `spinner` an inline wait.
		props: { value: count, indeterminate: flag, label: text, appearance: option(O.ProgressStyle, "bar") },
	}),
	emptyState: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: {
			title: text,
			description: text,
			icon: value(O.IconName),
			illustration: option(O.EmptyIllustration, "none"),
		},
		slots: ["action"],
	}),
	richText: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: { blocks: value(Content.RichText) },
		events: {
			pressMention: mention,
			pressLink: Schema.Struct({ url: Schema.String }),
			// A code block's copy button; the screen copies through `Clipboard`.
			copyCode,
		},
	}),
	// Today's hand-drawn SVG charts (`customers/charts`) as one primitive. Values come per x
	// label; the renderer draws axes, gridlines, the crosshair and the tooltip; `hover` reports the
	// index under the pointer for a screen that shows it elsewhere. iOS draws it with Swift Charts.
	chart: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: {
			kind: option(O.ChartKind, "line"),
			label: text,
			series: value(Schema.Array(Content.ChartSeries)),
			labels: value(Schema.Array(Schema.String)),
			format: option(O.ChartFormat, "number"),
			currency: text,
			size: option(O.ChartSize, "regular"),
			legend: flag,
			// A stacked bar's net line, and the evidence bars' highlighted tail (`highlightFrom`).
			net: flag,
			highlightFrom: count,
			loading: flag,
			// The tooltip's heading per label (`Mon, Oct 12` over the tick's `Oct 12`), and the
			// evidence bars' dashed baseline at a value of the page's (else `net`'s prior mean).
			headings: value(Schema.Array(Schema.String)),
			baseline: value(Schema.Finite),
		},
		events: {
			hover: Schema.Struct({ index: Schema.NullOr(Schema.Finite) }),
			press: Schema.Struct({ index: Schema.Finite }),
		},
	}),
	// A year of days as levels (`charts/calendar-heatmap.ts`); arrow keys step the selection.
	heatmap: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: { label: text, days: value(Schema.Array(Content.HeatmapDay)), selected: text },
		events: { select: Schema.Struct({ date: Schema.String }) },
		commands: ["scrollTo"],
	}),
	// A KPI (`customers/ui/kpi-tile.ts`): its value, a delta pill whose tone the view
	// decides from what is good, a comparison line, and a sparkline in `chart`.
	statTile: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: {
			label: text,
			value: text,
			detail: text,
			definition: text,
			delta: text,
			trend: option(O.StatTrend, "none"),
			deltaTone: option(O.StatDeltaTone, "neutral"),
			comparison: text,
			loading: flag,
			href: text,
		},
		slots: ["chart", "action"],
		events: { press: none },
	}),
	// A code snippet outside a message (an MCP URL, a webhook payload), highlighted by
	// `language`, with a copy button that raises `copy`.
	codeBlock: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: { code: text, language: text, title: text, copyable: flag, wrap: flag },
		events: { copy: none },
	}),
	// The kit's callout and the chat's "N new messages" band (`list-new-messages-bar`); its
	// children are extra content (a token shown once, a form), `actions` its buttons.
	banner: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "elements",
		props: {
			tone: option(O.BadgeTone, "info"),
			appearance: option(O.BannerStyle, "callout"),
			title: text,
			description: text,
			icon: value(O.IconName),
			dismissible: flag,
		},
		slots: ["actions"],
		events: { dismiss: none },
	}),
	channelIcon: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: {
			emoji: text,
			private: flag,
			customer: value(Content.Logo),
			partners: value(Schema.Array(Content.Logo)),
			sync: option(O.ProviderMark, "none"),
			tile: flag,
			tileBorder: flag,
		},
	}),
	peopleStrip: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "none",
		props: { people: value(Schema.Array(Content.StripPerson)) },
		events: { press: ids },
	}),
	callTile: tag({
		group: "content",
		web: "A1",
		ios: "S1",
		content: "elements",
		props: {
			label: text,
			detail: text,
			kind: option(O.CallTileKind, "person"),
			speaking: flag,
			video: flag,
		},
		slots: ["media", "marks", "actions"],
		events: { press: none },
	}),
} as const satisfies Readonly<Record<string, TagSpec>>
