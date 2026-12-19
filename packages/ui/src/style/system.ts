/**
 * Hazel's v2 `StyleSystem` (`@mapletechlabs/tessera/style` + `@mapletechlabs/tessera/hazel`):
 * extends the shared `hazelSystem` preset with Hazel-specific surfaces, typed `extension` and
 * `role` recipes, and declarative primitive overrides that replace handwritten CSS backstops.
 */
import { hazelSystem, hazelVocabularyEnums } from "@mapletechlabs/tessera/hazel"
import { alpha, extendSystem, lit, px, themed } from "@mapletechlabs/tessera/style"
import { callStage } from "@mapletechlabs/tessera/style/recipes/callStage"
import { callTile } from "@mapletechlabs/tessera/style/recipes/callTile"
import { composer } from "@mapletechlabs/tessera/style/recipes/composer"
import { message } from "@mapletechlabs/tessera/style/recipes/message"

export { hazelVocabularyEnums }

/**
 * Hazel's complete cross-platform `StyleSystem` compiled to Web CSS (`tokens.css`) and Apple
 * SwiftUI (`Theme.swift` / `TesseraTheme.generated.swift`).
 */
export const hazelAppSystem = extendSystem(hazelSystem, {
	name: "tessera",
	configure: (s) => {
		const callTileOverride = s.extendRecipe(callTile, {
			parts: {
				label: { kind: "part", layer: "overlay" },
				marks: { kind: "slot", layer: "overlay" },
				actions: { kind: "slot", layer: "overlay" },
				media: { kind: "slot", layer: "underlay" },
			},
			base: {
				root: {
					width: "full",
					aspectRatio: 16 / 9,
					minWidth: "0",
					minHeight: "0",
					overflow: "clip",
					host: {
						web: {
							isolation: "isolate",
							display: "grid",
							placeItems: "center",
							container: "ts-call-tile / inline-size",
						},
					},
				},
				parts: {
					media: {
						pin: { at: "fill" },
						zIndex: 0,
						hidden: true,
					},
					label: {
						pin: { at: "bottomStart", offsetX: "2", offsetY: "2" },
						zIndex: 1,
						minWidth: "0",
						host: { web: { maxWidth: "calc(100% - var(--ts-space-4))" } },
					},
					name: { shrink: true, minWidth: "0" },
					detail: { minWidth: "0", host: { web: { flexShrink: 2 } } },
					marks: {
						pin: { at: "bottomEnd", offsetX: "2", offsetY: "2" },
						zIndex: 1,
					},
					actions: {
						pin: { at: "topEnd", offsetX: "2", offsetY: "2" },
						zIndex: 2,
						opacity: 0,
						transition: "fast",
						transitionEase: "out",
					},
				},
				states: {
					hover: { parts: { actions: { opacity: 1 } } },
					focusWithin: { parts: { actions: { opacity: 1 } } },
				},
			},
			flags: {
				video: { parts: { media: { host: { web: { display: "block" } } } } },
			},
		})

		const callStageOverride = s.extendRecipe(callStage, {
			base: {
				root: {
					width: "full",
					height: "full",
					overflow: "clip",
					host: {
						web: {
							display: "grid",
							gridTemplateColumns: "minmax(0, 1fr)",
							gridTemplateRows: "auto minmax(0, 1fr) auto auto",
							outline: "none",
							minHeight: "calc(var(--ts-space-16) * 6)",
						},
					},
				},
				parts: {
					header: { minWidth: "0", host: { web: { gridRow: 1 } } },
					tiles: {
						minWidth: "0",
						minHeight: "0",
						overflow: "clip",
						layout: "row",
						wrap: true,
						justify: "center",
						host: { web: { gridRow: 2, alignContent: "center" } },
					},
					strip: {
						minWidth: "0",
						scrollbar: "hidden",
						host: { web: { gridRow: 3, justifyContent: "safe center" } },
					},
					controls: { minWidth: "0", host: { web: { gridRow: 4 } } },
				},
			},
			options: {
				layout: {
					spotlight: {
						parts: {
							tiles: { wrap: false, align: "stretch" },
						},
					},
				},
			},
		})

		const composerOverride = s.extendRecipe(composer, {
			base: {
				root: {
					transition: "fast",
					transitionEase: "out",
					host: { web: { position: "relative" } },
				},
				parts: {
					input: {
						whitespace: "pre-wrap",
						overflowWrap: "anywhere",
						caretColor: "primary",
						cursor: "text",
						host: {
							web: {
								position: "relative",
								fontVariantLigatures: "none",
								fontFeatureSettings: '"liga" 0',
								outline: "none",
							},
						},
					},
					quote: {
						marginY: "1",
						italic: true,
						host: { web: { position: "relative" } },
					},
					codeBlock: {
						marginY: "2",
						overflow: "scrollX",
						whitespace: "pre-wrap",
					},
					suggestion: { cursor: "pointer" },
					suggestionFace: {
						cornerShape: "continuous",
						host: { web: { position: "relative" } },
					},
				},
				states: {
					// The card is focused most of the time, so focus stays quiet (hover border, no halo).
					focusWithin: { root: { borderColor: "border-hover" } },
				},
			},
			flags: {
				canSend: {
					parts: {
						send: { cursor: "pointer" },
					},
					partStates: {
						send: {
							hover: {
								root: { background: "primary-hover" },
								parts: { sendIcon: { color: "primary-icon-hover" } },
							},
							pressed: {
								root: { scale: 0.96, host: { web: { transitionDuration: "0s" } } },
							},
						},
					},
				},
			},
		})

		const messageOverride = s.extendRecipe(message, {
			base: {
				root: {
					layout: "column",
					marginTop: "2",
					textAlign: "start",
					cursor: "default",
					host: { web: { position: "relative", outline: "none" } },
				},
				parts: {
					main: { host: { web: { position: "relative" } } },
					avatar: { shrink: false, alignSelf: "start", cursor: "pointer", radius: "xl" },
					avatarImage: { overflow: "clip", cornerShape: "continuous" },
					gutterTime: {
						layout: "row",
						alignSelf: "start",
						align: "center",
						justify: "end",
						width: "10",
						paddingEnd: "1",
						opacity: 0,
						host: { web: { height: "var(--ts-text-reading-leading)" } },
					},
					body: { minWidth: "0" },
					header: { layout: "row", align: "baseline" },
					author: { cursor: "pointer", overflowWrap: "anywhere" },
					text: { whitespace: "pre-wrap", host: { web: { overflowWrap: "break-word" } } },
				},
				states: {
					focusVisible: {
						root: {
							background: "secondary",
							focusRing: { color: "ring", width: 2, offset: -2 },
						},
					},
				},
			},
			flags: {
				grouped: { root: { marginTop: "0" } },
				pinned: {
					root: {
						paddingStart: "2",
						radiusCorners: [px(0), "lg", "lg", px(0)],
						host: { web: { borderLeft: "var(--ts-space-1) solid var(--ts-color-warning)" } },
					},
					states: {
						hover: { root: { background: "warning-tint-hover" } },
						focusVisible: { root: { background: "warning-tint-hover" } },
					},
				},
			},
		})

		// --- Typed Extension Recipes ---

		/** `BrandPanel`: auth/onboarding aside panel over seasonal artwork. */
		const brandPanel = s.defineRecipe({
			extension: "BrandPanel",
			parts: {
				surface: "part",
				panel: { kind: "part", in: "surface" },
				picture: { kind: "part", in: "panel", layer: "underlay" },
				home: { kind: "part", in: "panel" },
				card: { kind: "part", in: "panel" },
				tagline: { kind: "part", in: "card" },
			},
			base: {
				root: { margin: "0", grow: true, shrink: true, layout: "column" },
				parts: {
					surface: { grow: true, shrink: true, layout: "column" },
					panel: { grow: true, shrink: true, layout: "column", color: "fg" },
					picture: {
						hidden: true,
						pin: { at: "fill" },
						width: "full",
						height: "full",
						objectFit: "cover",
						objectPosition: "top",
						host: { web: { objectPosition: "left top", imageRendering: "pixelated" } },
					},
					home: {
						zIndex: 20,
						layout: "row",
						align: "center",
						gap: "2",
						alignSelf: "start",
						radius: "sm",
						host: { web: { position: "relative", color: "inherit", textDecoration: "none" } },
					},
					card: {
						hidden: true,
						zIndex: 20,
						radius: "xl",
						background: alpha(lit("#000"), 0.6),
						padding: "6",
						ring: alpha(lit("#fff"), 0.1),
						host: {
							web: {
								position: "relative",
								marginTop: "auto",
								backdropFilter: "blur(8px)",
								WebkitBackdropFilter: "blur(8px)",
							},
						},
					},
					tagline: {
						margin: "0",
						fontSize: 18,
						leading: px(28),
						color: lit("#fff"),
					},
				},
				partStates: {
					home: {
						focusVisible: { root: { focusRing: { color: "ring", width: 2, offset: 2 } } },
					},
				},
			},
		})

		/** `GifPicker`: popover GIF search & picker panel (`packages/ui/src/web/primitives/overlays/gifPicker.ts`). */
		const gifPicker = s.defineRecipe({
			extension: "GifPicker",
			parts: {
				surface: "part",
				gifPanel: { kind: "part", in: "surface" },
				gifHeader: { kind: "part", in: "gifPanel" },
				gifSearchBox: { kind: "part", in: "gifHeader" },
				gifSearchIcon: { kind: "part", in: "gifSearchBox" },
				search: { kind: "part", in: "gifSearchBox" },
				gifChips: { kind: "part", in: "gifPanel" },
				gifChip: { kind: "part", in: "gifChips" },
				gifNote: { kind: "part", in: "gifPanel" },
				gifLink: { kind: "part", in: "gifNote" },
				gifResults: { kind: "part", in: "gifPanel" },
				gifs: { kind: "part", in: "gifResults" },
				gif: { kind: "part", in: "gifs" },
				gifImg: { kind: "part", in: "gif" },
				gifState: { kind: "part", in: "gifResults", layer: "overlay" },
				gifStateTitle: { kind: "part", in: "gifState" },
				gifPager: { kind: "part", in: "gifResults" },
				gifFooter: { kind: "part", in: "gifPanel" },
				gifAttribution: { kind: "part", in: "gifFooter" },
			},
			base: {
				root: { margin: "0" },
				parts: {
					gifPanel: {
						hidden: true,
						overflow: "clip",
						borderWidth: "hairline",
						borderColor: "overlay-border",
						radius: "xl",
						background: "overlay",
						color: "overlay-fg",
						shadow: "lg",
						font: "sans",
						host: {
							web: {
								width: "min(calc(100vw - var(--ts-space-4)), calc(var(--ts-space-20) * 5))",
								height: "min(var(--ts-space-105), 60dvh)",
							},
						},
					},
					gifHeader: {
						shrink: false,
						paddingTop: "2",
						paddingX: "2",
						paddingBottom: "1",
					},
					gifSearchBox: {
						layout: "row",
						align: "center",
						gap: "2",
						minHeight: "9",
						paddingX: "2.5",
						radius: "lg",
						background: "field",
						color: "muted-fg",
					},
					gifSearchIcon: { size: "4", shrink: false },
					search: {
						grow: true,
						minWidth: "0",
						borderWidth: "none",
						background: "transparent",
						color: "fg",
						text: "body",
						placeholderColor: "muted-fg",
						host: { web: { outline: "none" } },
					},
					gifChips: {
						layout: "row",
						shrink: false,
						gap: "1.5",
						overflow: "scrollX",
						paddingY: "1",
						paddingX: "3",
						scrollbar: "hidden",
					},
					gifChip: {
						shrink: false,
						height: "7",
						paddingX: "2.5",
						borderWidth: "hairline",
						borderColor: "border",
						radius: "md",
						background: "transparent",
						color: "muted-fg",
						cursor: "pointer",
						strong: true,
						text: "caption",
						nowrap: true,
						host: { web: { fontFamily: "inherit" } },
					},
					gifNote: {
						layout: "row",
						shrink: false,
						align: "center",
						gap: "2",
						paddingY: "1",
						paddingX: "3",
						color: "muted-fg",
						text: "caption",
					},
					gifLink: {
						padding: "0",
						borderWidth: "none",
						background: "transparent",
						color: "fg",
						cursor: "pointer",
						strong: true,
						host: { web: { fontFamily: "inherit", fontSize: "inherit" } },
					},
					gifResults: {
						grow: true,
						overflow: "scrollY",
						paddingTop: "1",
						paddingX: "3",
						paddingBottom: "0",
						host: { web: { overscrollBehavior: "contain" } },
					},
					gifs: {
						margin: "0",
						padding: "0",
						host: { web: { columns: 2, columnGap: "var(--ts-space-2)", listStyle: "none" } },
					},
					gif: {
						fill: true,
						marginBottom: "2",
						padding: "0",
						borderWidth: "none",
						overflow: "clip",
						radius: "md",
						background: alpha("muted", 0.6),
						cursor: "pointer",
						host: { web: { display: "block", breakInside: "avoid", outline: "none" } },
					},
					gifImg: {
						width: "full",
						height: "full",
						objectFit: "cover",
						host: { web: { display: "block" } },
					},
					gifState: {
						pin: { at: "fill" },
						layout: "column",
						align: "center",
						justify: "center",
						gap: "3",
						paddingX: "6",
						textAlign: "center",
						color: "muted-fg",
						text: "label",
					},
					gifStateTitle: { color: "fg", strong: true },
					gifPager: {
						layout: "column",
						align: "center",
						gap: "2",
						paddingY: "4",
						color: "muted-fg",
						text: "caption",
					},
					gifFooter: {
						layout: "row",
						shrink: false,
						justify: "end",
						paddingY: "1.5",
						paddingX: "3",
						ruleTop: "overlay-border",
					},
					gifAttribution: {
						color: "muted-fg",
						text: "micro",
						strong: true,
						host: { web: { textDecoration: "none" } },
					},
				},
				regular: {
					parts: {
						gifPanel: {
							width: px(400),
							height: "105",
						},
					},
				},
				partStates: {
					gifPanel: {
						open: { root: { layout: "column" } },
					},
					gifSearchBox: {
						hover: { root: { background: "field-hover" } },
						focusWithin: { root: { background: "field-hover" } },
					},
					search: {
						focus: { root: { focusRing: null } },
						focusVisible: { root: { focusRing: null } },
					},
					gifChip: {
						selected: {
							root: {
								background: "chip-selected",
								borderColor: "chip-selected-border",
								color: "fg",
							},
						},
						hover: { root: { background: "secondary", color: "fg" } },
						focusVisible: { root: { focusRing: { color: "ring", width: 2, offset: 1 } } },
					},
					gifLink: {
						hover: {
							root: {
								host: { web: { textDecoration: "underline", textUnderlineOffset: "2px" } },
							},
						},
						focusVisible: { root: { focusRing: { color: "ring", width: 2, offset: 1 } } },
					},
					gif: {
						hover: { root: { opacity: 0.9 } },
						focusVisible: { root: { ring: { color: "ring", width: 2 } } },
					},
					gifAttribution: {
						hover: { root: { color: "fg" } },
					},
				},
			},
		})

		/** `CallVideo`: live WebRTC video element inside `ts:callTile`'s `media` slot. */
		const callVideo = s.defineRecipe({
			extension: "CallVideo",
			parts: {
				surface: "part",
				video: { kind: "part", in: "surface" },
			},
			base: {
				root: { margin: "0", width: "full", height: "full" },
				parts: {
					surface: { width: "full", height: "full" },
					video: {
						width: "full",
						height: "full",
						host: { web: { display: "block", borderRadius: "inherit" } },
					},
				},
			},
		})

		/** `ShortcutRecorder`: keybind button & live shortcut recorder extension. */
		const shortcutRecorder = s.defineRecipe({
			extension: "ShortcutRecorder",
			parts: {
				surface: "part",
				button: { kind: "part", in: "surface" },
				keys: { kind: "part", in: "button" },
				hint: { kind: "part", in: "button" },
				dot: { kind: "part", in: "hint" },
				dotPing: { kind: "part", in: "dot", layer: "overlay" },
				dotCore: { kind: "part", in: "dot" },
				empty: { kind: "part", in: "button" },
			},
			base: {
				root: { margin: "0" },
				parts: {
					button: {
						layout: "row",
						align: "center",
						justify: "end",
						gap: "1",
						height: "9",
						minWidth: px(144),
						paddingX: "2",
						radius: "lg",
						borderWidth: "hairline",
						borderColor: "transparent",
						background: "transparent",
						cursor: "pointer",
						transition: "fast",
						host: { web: { outline: "none" } },
					},
					keys: { layout: "row", align: "center", gap: "1" },
					hint: { layout: "row", align: "center", gap: "1.5", color: "primary", text: "caption" },
					dot: { layout: "row", size: "2" },
					dotPing: {
						pin: { at: "fill" },
						size: "full",
						radius: "full",
						background: "primary",
						opacity: 0.6,
						host: { web: { animation: "ping 1s cubic-bezier(0, 0, 0.2, 1) infinite" } },
					},
					dotCore: {
						size: "2",
						radius: "full",
						background: "primary",
						host: { web: { position: "relative" } },
					},
					empty: { color: "muted-fg", text: "caption" },
				},
				partStates: {
					button: {
						selected: {
							root: {
								borderColor: "primary",
								background: alpha("primary", 0.05),
								ring: { color: alpha("primary", 0.15), width: 4 },
							},
						},
						hover: {
							root: {
								borderColor: "border",
								background: alpha("secondary", 0.5),
							},
						},
						focusVisible: {
							root: { ring: { color: alpha("ring", 0.4), width: 2 } },
						},
					},
				},
			},
		})

		/** `HtmlRender`: sandboxed bot HTML render embed (inline + fullscreen). */
		const htmlRender = s.defineRecipe({
			extension: "HtmlRender",
			parts: {
				surface: "part",
				root: { kind: "part", in: "surface" },
				viewport: { kind: "part", in: "root" },
				frame: { kind: "part", in: "viewport" },
				status: { kind: "part", in: "viewport", layer: "overlay" },
				controls: { kind: "part", in: "root" },
				control: { kind: "part", in: "controls" },
			},
			base: {
				root: { margin: "0" },
				parts: {
					root: { bleedX: "2" },
					viewport: { overflow: "clip" },
					frame: {
						width: "full",
						borderWidth: "none",
						background: "transparent",
						host: { web: { display: "block" } },
					},
					status: {
						pin: { at: "fill", inset: "2" },
						layout: "row",
						align: "center",
						justify: "center",
						radius: "lg",
						background: "muted",
						color: "muted-fg",
						text: "caption",
					},
					controls: { layout: "row", align: "center", gap: "3", paddingX: "2" },
					control: {
						layout: "inline-row",
						align: "center",
						gap: "1",
						paddingY: "1",
						radius: "sm",
						borderWidth: "none",
						background: "transparent",
						color: "muted-fg",
						text: "caption",
						cursor: "pointer",
						transition: "fast",
						host: { web: { outline: "none" } },
					},
				},
				partStates: {
					root: {
						open: {
							root: {
								margin: "0",
								minHeight: "0",
								grow: true,
								host: { web: { height: "75dvh" } },
							},
							parts: {
								viewport: { width: "full", height: "full" },
								frame: { width: "full", height: "full" },
								status: {
									pin: { at: "fill", inset: "0" },
									background: "transparent",
									text: "label",
								},
							},
						},
					},
					status: {
						invalid: {
							root: {
								background: "transparent",
								borderWidth: "hairline",
								borderColor: alpha("border", 0.6),
							},
						},
					},
					control: {
						hover: { root: { color: "fg" } },
						focusVisible: {
							root: {
								color: "fg",
								ring: { color: "primary", width: 1 },
							},
						},
					},
				},
			},
		})

		// --- Named Semantic Roles ---

		/** Reusable retry button inside `GifPicker` (`gifState` and `gifPager`). */
		const gifRetryRole = s.defineRecipe({
			role: "gifRetry",
			base: {
				root: {
					height: "8",
					paddingX: "3",
					borderWidth: "hairline",
					borderColor: "border",
					radius: "lg",
					background: "transparent",
					color: "fg",
					cursor: "pointer",
					strong: true,
					shadow: "xs",
					host: { web: { fontFamily: "inherit", fontSize: "inherit" } },
				},
				states: {
					hover: { root: { background: "secondary" } },
					focusVisible: { root: { focusRing: { color: "ring", width: 2, offset: 1 } } },
				},
			},
		})

		/** Reusable keycap chip used by `ShortcutRecorder` (live vs idle). */
		const shortcutCapRole = s.defineRecipe({
			role: "shortcutCap",
			base: {
				root: {
					layout: "inline-row",
					align: "center",
					justify: "center",
					height: "5",
					minWidth: "5",
					paddingX: "1",
					radius: "sm",
					borderWidth: "hairline",
					borderColor: "border",
					background: "secondary",
					color: "fg",
					font: "mono",
					text: "caption",
				},
				states: {
					emphasized: {
						root: {
							borderColor: alpha("primary", 0.4),
							background: alpha("primary", 0.1),
							color: "primary",
						},
					},
				},
			},
		})

		// --- Cascading Surfaces ---

		/**
		 * `media`: dark-over-photo/video chrome (lightbox, full-bleed media overlays, brand panel).
		 * Remaps foreground, muted ink, borders, and focus ring so any primitive inside stays crisp
		 * over dark photographic or video surfaces in both light and dark modes.
		 */
		const mediaSurface = s.defineSurface({
			name: "media",
			colorScheme: "dark",
			tokens: {
				color: {
					bg: themed(lit("#000000"), lit("#000000")),
					surface: themed(alpha(lit("#000000"), 0.5), alpha(lit("#000000"), 0.5)),
					fg: themed(lit("#ffffff"), lit("#ffffff")),
					"muted-fg": themed(alpha(lit("#ffffff"), 0.6), alpha(lit("#ffffff"), 0.6)),
					border: themed(alpha(lit("#ffffff"), 0.1), alpha(lit("#ffffff"), 0.1)),
					"border-hover": themed(alpha(lit("#ffffff"), 0.2), alpha(lit("#ffffff"), 0.2)),
					wash: themed(alpha(lit("#ffffff"), 0.1), alpha(lit("#ffffff"), 0.1)),
					"wash-strong": themed(alpha(lit("#ffffff"), 0.16), alpha(lit("#ffffff"), 0.16)),
				},
			},
		})

		return {
			overrides: [callTileOverride, callStageOverride, composerOverride, messageOverride],
			recipes: [
				brandPanel,
				gifPicker,
				callVideo,
				shortcutRecorder,
				htmlRender,
				gifRetryRole,
				shortcutCapRole,
			],
			surfaces: [mediaSurface],
		}
	},
})
