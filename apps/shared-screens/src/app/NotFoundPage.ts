// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/** A path the app has no page for, on every host: what was asked for, and the way home. */
import { UiSchema } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"

export const NotFoundProps = Schema.Struct({
	path: Schema.String,
	/** Where "Go home" leads: the workspace's home, or `/`. */
	homeHref: Schema.String,
})

export const NotFoundPage = Hazel.component({
	name: "NotFoundPage",
	props: NotFoundProps,
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({}),
}).make({
	init: () => ({}),
	update: {},
	view: (h) =>
		h.screen
			.key("not-found")
			.surface("page")
			.children(
				h.emptyState
					.title("Page not found")
					.description(`Nothing lives at ${h.props.path}.`)
					.icon("search")
					.action(h.link.label("Go home").href(h.props.homeHref)),
			),
})
