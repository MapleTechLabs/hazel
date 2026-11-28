import type { Attribute, ChildAttribute, Html, HtmlBuilder } from "foldkit/html"
import { twMerge } from "tailwind-merge"
import { IconChevronDown } from "../../icons"
import { ariaButton, button } from "../../ui/button"
import { kbd } from "./shortcuts"

/** The queue's inline row actions (the customer page draws them). */

/** One inline row action: `[icon] Assign`. Pass a menu's trigger `attributes` and `overlay` to open it. */
export const queueAction = <M>(
	h: HtmlBuilder<M>,
	options: Readonly<{
		label: string
		icon?: Html
		onPress?: M
		/** An icon-only action (`⋯`) is named by `label`. */
		iconOnly?: boolean
		/** The action's queue key, shown after the label (`A`, `H`, `D`). */
		shortcut?: string
		attributes?: ReadonlyArray<Attribute<M> | ChildAttribute>
		overlay?: Html
	}>,
): Html =>
	button(
		h,
		{
			intent: options.iconOnly ? "plain" : "outline",
			size: options.iconOnly ? "sq-xs" : "xs",
			onPress: options.onPress,
			attributes: [
				...(options.iconOnly ? [h.AriaLabel(options.label)] : []),
				...(options.attributes ?? []),
			],
		},
		[
			...(options.icon ? [options.icon] : []),
			...(options.iconOnly ? [] : [options.label]),
			...(options.shortcut === undefined ? [] : [kbd(h, options.shortcut, "-mr-0.5 h-4 min-w-4")]),
			...(options.overlay ? [options.overlay] : []),
		],
	)
