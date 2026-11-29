// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * A page that belongs to another platform (the desktop app's settings and sign-in handoff), drawn
 * where a link to it lands on this one: what it is and where to find it.
 */
import { UiSchema } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"

export const UnavailableProps = Schema.Struct({ title: Schema.String, description: Schema.String })

export const UnavailablePage = Hazel.component({
	name: "UnavailablePage",
	props: UnavailableProps,
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({}),
}).make({
	init: () => ({}),
	update: {},
	view: (h) =>
		h.screen
			.key("unavailable")
			.surface("page")
			.children(h.emptyState.title(h.props.title).description(h.props.description)),
})
