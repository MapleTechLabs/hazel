import { defineRecipe } from "../recipe.ts"
import type { ButtonSize, ButtonVariant } from "../schema.ts"

/**
 * `button` (`apps/web/src/core/components/ui/button.styles.ts`): intent `plain` is `ghost`;
 * sizes `lg`, `md`, `sm`, `xs` are `large`, `regular`, `small`, `xsmall`; `sq-*` are those with
 * `iconOnly`; `isCircle` is `circle`. A `ghost` `toggle` that is `selected` keeps the pressed fill;
 * a `ghost` that is `destructive` is drawn in danger ink (a call's hang up, its muted mic).
 */
export const button = defineRecipe<
	{ readonly variant: ButtonVariant; readonly size: ButtonSize },
	"iconOnly" | "circle" | "toggle" | "destructive" | "regularOnly" | "compactIconOnly",
	"icon" | "detail" | "label" | "trailingIcon" | "remove" | "shortcut"
>({
	primitive: "button",
	parts: {
		icon: "part",
		detail: "part",
		label: "part",
		trailingIcon: "part",
		remove: "part",
		shortcut: "part",
	},
	base: {
		root: {
			layout: "inline-row",
			align: "center",
			justify: "center",
			nowrap: true,
			borderWidth: "hairline",
			borderColor: "transparent",
			radius: "lg",
			strong: true,
			transition: "fast",
		},
		parts: {
			icon: { shrink: false, bleedX: "0.5" },
			// `Sort` before the sort's label, in muted ink.
			detail: { color: "muted-fg", shrink: false },
			trailingIcon: { size: "3", shrink: false, bleedX: "px", color: "muted-fg" },
			// A queue action's key (`pk0-action-shortcut`, `kbd(h, key, "-mr-0.5 h-4 min-w-4")`): a small
			// key cap after the label; hidden below `md` (the renderer's, as `max-md:hidden`).
			shortcut: {
				layout: "inline-row",
				align: "center",
				justify: "center",
				minHeight: "4",
				minWidth: "4",
				paddingX: "1",
				text: "micro",
				nowrap: true,
				strong: true,
				color: "fg-3",
				background: "bg",
				borderWidth: "hairline",
				borderColor: "border",
				radius: "sm",
				shadow: "xs",
				shrink: false,
			},
			// A filter chip's trailing remove mark (`filter-bar.ts` `filterChip`).
			remove: {
				size: "4",
				shrink: false,
				bleedX: "0.5",
				color: "muted-fg",
				radius: "sm",
				transition: "fast",
			},
		},
	},
	options: {
		variant: {
			default: "primary",
			values: {
				primary: {
					root: { background: "primary", color: "primary-fg", shadow: "control" },
					parts: { icon: { color: "primary-icon" } },
					states: {
						hover: {
							root: { background: "primary-hover" },
							parts: { icon: { color: "primary-icon-hover" } },
						},
						pressed: { root: { background: "primary-hover" } },
					},
				},
				secondary: {
					root: { background: "secondary", color: "secondary-fg" },
					parts: { icon: { color: "muted-fg" } },
					states: {
						hover: {
							root: { background: "secondary-hover" },
							parts: { icon: { color: "secondary-icon-hover" } },
						},
						pressed: { root: { background: "secondary-hover" } },
					},
				},
				outline: {
					root: { background: "transparent", color: "fg", borderColor: "border", shadow: "xs" },
					parts: { icon: { color: "muted-fg" } },
					states: {
						hover: {
							root: { background: "secondary", borderColor: "border-hover" },
							parts: { icon: { color: "fg" } },
						},
						pressed: { root: { background: "secondary" } },
					},
				},
				ghost: {
					root: { background: "transparent", color: "fg" },
					parts: { icon: { color: "muted-fg" } },
					states: {
						hover: { root: { background: "secondary" }, parts: { icon: { color: "fg" } } },
						pressed: { root: { background: "secondary" } },
					},
				},
				// toggle-chip.ts as the DMs filter uses it: outlined and muted, tinted while `selected`.
				chip: {
					root: {
						background: "transparent",
						color: "muted-fg",
						borderColor: "border",
						radius: "full",
					},
					parts: { icon: { color: "muted-fg" } },
					states: {
						selected: {
							root: {
								background: "chip-selected",
								borderColor: "chip-selected-border",
								color: "fg",
							},
						},
						hover: { root: { background: "secondary", color: "fg" } },
						pressed: { root: { background: "secondary", color: "fg" } },
					},
				},
				// filter-bar.ts `filterChip`: `h-8 rounded-lg border bg-secondary/50 text-sm`, the
				// value medium and truncated; the remove half's divider is the renderer's.
				filter: {
					root: {
						background: "secondary-half",
						color: "fg",
						borderColor: "border",
						radius: "lg",
						paddingY: "0",
						text: "label",
						strong: false,
					},
					parts: {
						detail: { color: "muted-fg" },
						label: { truncate: true, strong: true },
						remove: { bleedX: "0", radius: "none" },
					},
					// The seed has no hover; a press still answers, for touch.
					states: { pressed: { root: { background: "secondary" } } },
				},
				// A toolbar's text action with no box (the composer's Attach, GIF and Emoji, `composer/view.ts`):
				// `p-0 font-semibold text-muted-fg text-xs hover:text-fg`, the icon `size-4 text-muted-fg`.
				quiet: {
					root: { background: "transparent", color: "muted-fg", radius: "xs", weight: "semibold" },
					parts: { icon: { color: "muted-fg" } },
					states: { hover: { root: { color: "fg" } }, pressed: { root: { color: "fg" } } },
				},
				// A customer's tag (`pk5-tag-chip`): `rounded bg-secondary text-secondary-fg text-xs`, its
				// remove mark `size-2.5` and muted until hovered.
				tag: {
					root: { background: "secondary", color: "secondary-fg", radius: "sm", strong: false },
					parts: { remove: { size: "2.5", bleedX: "0", color: "muted-fg" } },
					states: {
						hover: { parts: { remove: { color: "fg" } } },
						pressed: { root: { background: "secondary-hover" } },
					},
				},
				// `+ Filter`: the plain intent with `border-border border-dashed text-fg-3 hover:text-fg`.
				dashed: {
					root: {
						background: "transparent",
						color: "fg-3",
						borderColor: "border",
						borderStyle: "dashed",
					},
					parts: { icon: { color: "muted-fg" } },
					states: {
						hover: {
							root: { background: "secondary", color: "fg" },
							parts: { icon: { color: "fg" } },
						},
						pressed: { root: { background: "secondary" } },
					},
				},
				warning: {
					root: { background: "warning", color: "warning-fg", shadow: "control" },
					parts: { icon: { color: "warning-icon" } },
					states: {
						hover: {
							root: { background: "warning-hover" },
							parts: { icon: { color: "warning-icon-hover" } },
						},
						pressed: { root: { background: "warning-hover" } },
					},
				},
				danger: {
					root: { background: "danger", color: "danger-fg", shadow: "control" },
					parts: { icon: { color: "danger-icon" } },
					states: {
						hover: {
							root: { background: "danger-hover" },
							parts: { icon: { color: "danger-icon-hover" } },
						},
						pressed: { root: { background: "danger-hover" } },
					},
				},
			},
		},
		size: {
			default: "regular",
			values: {
				large: {
					root: {
						minHeight: "10",
						gap: "2",
						paddingX: { step: "3.5", lessBorder: true },
						paddingY: { step: "3", lessBorder: true },
						text: "body",
					},
					parts: { icon: { size: "5" } },
					regular: {
						root: {
							minHeight: "9",
							paddingX: "3",
							paddingY: { step: "1.5", lessBorder: true },
							leading: "7",
						},
						parts: { icon: { size: "4.5" } },
					},
				},
				regular: {
					root: {
						minHeight: "10",
						gap: "2",
						paddingX: { step: "3.5", lessBorder: true },
						paddingY: { step: "2.5", lessBorder: true },
						text: "body",
					},
					parts: { icon: { size: "5" } },
					regular: {
						root: {
							minHeight: "9",
							paddingX: "3",
							paddingY: { step: "1.5", lessBorder: true },
							leading: "6",
						},
						parts: { icon: { size: "4" } },
					},
				},
				small: {
					root: {
						minHeight: "9",
						gap: "1.5",
						paddingX: "3",
						paddingY: { step: "2", lessBorder: true },
						text: "body",
					},
					parts: { icon: { size: "4.5" } },
					regular: {
						root: {
							minHeight: "8",
							paddingX: { step: "3", lessBorder: true },
							paddingY: { step: "1.5", lessBorder: true },
						},
						parts: { icon: { size: "4" } },
					},
				},
				xsmall: {
					root: {
						minHeight: "8",
						gap: "1.5",
						paddingX: { step: "3", lessBorder: true },
						paddingY: { step: "1.5", lessBorder: true },
						text: "label",
					},
					parts: { icon: { size: "3.5", bleedX: "px" } },
					regular: {
						root: {
							minHeight: "7",
							paddingX: "2",
							paddingY: { step: "1.5", lessBorder: true },
							text: "caption",
						},
						parts: { icon: { size: "3" } },
					},
				},
				toolbar: {
					root: {
						minHeight: "10",
						gap: "1.5",
						paddingX: { step: "3", lessBorder: true },
						paddingY: { step: "1.5", lessBorder: true },
						text: "label",
					},
					parts: { icon: { size: "3.5", bleedX: "px" }, trailingIcon: { size: "3.5" } },
					regular: {
						root: {
							minHeight: "8",
							paddingX: "2",
							paddingY: { step: "1.5", lessBorder: true },
							text: "caption",
						},
						parts: { icon: { size: "3" }, trailingIcon: { size: "3" } },
					},
				},
			},
		},
	},
	flags: {
		// Square at its size: a row that runs out of room squeezes its text, never this.
		iconOnly: { root: { paddingX: "0", paddingY: "0", shrink: false } },
		circle: { root: { radius: "full" } },
		// Both only change a `ghost` (the compounds below).
		toggle: {},
		destructive: {},
		// `p5-adaptive`: drawn only from the regular size class, shown there in its own row.
		regularOnly: {
			root: { hidden: true },
			regular: { root: { hidden: false, layout: "inline-row" } },
		},
		// Its icon alone, square, at the compact size class only: a size class cannot take back a
		// square's width, so the web's square is the renderer's (`controls/styles.ts`).
		compactIconOnly: {},
	},
	compounds: [
		// A ghost toggle that is on (a call's mute and deafen) keeps the pressed fill, so on reads at a
		// glance without its glyph.
		{
			when: { variant: "ghost", toggle: true },
			style: {
				states: { selected: { root: { background: "secondary" }, parts: { icon: { color: "fg" } } } },
			},
		},
		// A quiet destructive action (hang up): danger ink on a danger tint under the pointer. On a
		// toggle the tint stays while it is on (a muted mic).
		{
			when: { variant: "ghost", destructive: true },
			style: {
				root: { color: "danger-subtle-fg" },
				parts: { icon: { color: "danger-subtle-fg" } },
				states: {
					selected: {
						root: { background: "danger-tint" },
						parts: { icon: { color: "danger-subtle-fg" } },
					},
					hover: {
						root: { background: "danger-tint" },
						parts: { icon: { color: "danger-subtle-fg" } },
					},
					pressed: { root: { background: "danger-tint" } },
				},
			},
		},
		// A chip has one size (`h-8 sm:h-7 px-3.5 text-sm`), so it overrides every `size`.
		{
			when: { variant: "chip" },
			style: {
				root: { minHeight: "8", gap: "1.5", paddingX: "3.5", paddingY: "0", text: "label" },
				regular: { root: { minHeight: "7", paddingX: "3.5", paddingY: "0", text: "label" } },
			},
		},
		// The filter chip keeps `text-sm` at every width; the value half pads `px-2.5`.
		{
			when: { variant: "filter" },
			style: {
				root: { paddingStart: "2.5", paddingX: "0", gap: "1", text: "label" },
				regular: { root: { paddingStart: "2.5", paddingX: "0", gap: "1", text: "label" } },
			},
		},
		// A tag has one size: `gap-1 py-0.5 pr-1 pl-1.5 text-xs` on the caption's 16px line, whatever
		// line height its `size` would set (`regular` is 24px at the regular size class).
		{
			when: { variant: "tag" },
			style: {
				root: {
					minHeight: "5",
					gap: "1",
					paddingStart: "1.5",
					paddingX: "1",
					paddingY: "0.5",
					text: "caption",
					leading: "4",
				},
				regular: {
					root: {
						minHeight: "5",
						gap: "1",
						paddingStart: "1.5",
						paddingX: "1",
						paddingY: "0.5",
						text: "caption",
						leading: "4",
					},
				},
			},
		},
		// The quiet action has one size: no padding or minimum height, `gap-1.5 text-xs`.
		{
			when: { variant: "quiet" },
			style: {
				root: { minHeight: "0", gap: "1.5", paddingX: "0", paddingY: "0", text: "caption" },
				parts: { icon: { size: "4" } },
				regular: {
					root: { minHeight: "0", gap: "1.5", paddingX: "0", paddingY: "0", text: "caption" },
					parts: { icon: { size: "4" } },
				},
			},
		},
		// `sortTrigger`: `gap-1` between `Sort`, the label and the chevron.
		{ when: { size: "toolbar", variant: "ghost" }, style: { root: { gap: "1" } } },
		{
			when: { iconOnly: true, size: "large" },
			style: {
				root: { size: "12" },
				parts: { icon: { size: "6" } },
				regular: { root: { size: "10" }, parts: { icon: { size: "5" } } },
			},
		},
		{
			when: { iconOnly: true, size: "regular" },
			style: {
				root: { size: "11" },
				parts: { icon: { size: "5" } },
				regular: { root: { size: "9" }, parts: { icon: { size: "4.5" } } },
			},
		},
		{
			when: { iconOnly: true, size: "small" },
			style: {
				root: { size: "10" },
				parts: { icon: { size: "4.5" } },
				regular: { root: { size: "8" }, parts: { icon: { size: "4" } } },
			},
		},
		{
			when: { iconOnly: true, size: "xsmall" },
			style: {
				root: { size: "8" },
				parts: { icon: { size: "3.5", bleedX: "0.5" } },
				regular: { root: { size: "7" }, parts: { icon: { size: "3" } } },
			},
		},
	],
	// Loading is busy, not off: it keeps more of its ink than disabled does.
	states: { disabled: { root: { opacity: 0.5 } }, loading: { root: { opacity: 0.7 } } },
	inert: ["disabled", "loading"],
})
