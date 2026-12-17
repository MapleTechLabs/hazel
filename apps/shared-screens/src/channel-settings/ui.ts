/**
 * What the channel settings tabs share: today's `pageHeader` at the `title` size, the tab's name over
 * its subtitle, with actions at its end.
 */
import type { Tessera } from "@hazel/ui/vocabulary/index"

export const pageHeader = <Msg>(
	h: Tessera.H<Msg>,
	options: Readonly<{
		title: string
		subtitle: string
		actions?: ReadonlyArray<Tessera.NoTextInput<Msg>>
	}>,
) => {
	const titles = h.stack
		.density("tight")
		.children(
			h.heading.level("2").size("large").children(options.title),
			h.text.role("label").tone("muted").children(options.subtitle),
		)
	// Compact puts the actions under the titles, at the start, as today's growing titles wrap them.
	return options.actions === undefined
		? titles
		: h.stack
				.axis("reflow")
				.density("regular")
				.align("start")
				.wrap()
				.children(titles, h.spacer, ...options.actions)
}
