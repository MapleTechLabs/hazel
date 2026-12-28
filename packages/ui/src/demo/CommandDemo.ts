/**
 * A command palette composed from the shared controls:
 * the screen owns the query, the scope, the suggestion and the keyboard's row. A top-placed sheet with
 * no chrome holds a bare search field over a listbox of items; the field takes the keys that move the
 * row and pick it, Tab or → accepts the completion, Backspace on an empty field leaves the scope.
 */
import { UiSchema } from "@effect/ui"
import { Schema } from "effect"
import { Tessera, TextField } from "../vocabulary/index.ts"

const Edit = { value: Schema.String, rev: Schema.Finite, edit: Schema.Finite }

export const CommandDemoMessage = UiSchema.TaggedEnum({
	Changed: Edit,
	Pressed: { chord: Schema.String },
	Accepted: {},
	LeftScope: {},
	Picked: { id: Schema.String },
})

export interface Command {
	readonly id: string
	readonly title: string
	readonly detail: string
}

export const commands: ReadonlyArray<Command> = [
	{ id: "github", title: "GitHub", detail: "github.com" },
	{ id: "gmail", title: "Gmail", detail: "mail.google.com" },
	{ id: "docs", title: "Docs", detail: "docs.google.com" },
]

const shown = (query: string) =>
	commands.filter((each) => each.title.toLowerCase().startsWith(query.toLowerCase()))

/** The rest of the first result's title after the query, when the query begins it. */
export const completionOf = (query: string): string => {
	const first = shown(query)[0]
	return query !== "" && first !== undefined ? first.title.slice(query.length) : ""
}

export const CommandDemo = Tessera.component({
	name: "CommandDemo",
	props: Schema.Struct({}),
	model: Schema.Struct({
		query: TextField.State,
		current: Schema.Finite,
		scope: Schema.NullOr(Schema.String),
		picked: Schema.NullOr(Schema.String),
	}),
	message: CommandDemoMessage,
}).make({
	init: () => ({ query: TextField.empty, current: 0, scope: "Tabs", picked: null }),
	update: {
		Changed: ($, edit) =>
			$.evolve({ query: (query) => TextField.changed(query, edit), current: () => 0 }),
		Pressed: ($, { chord }) => {
			const count = shown($.model.query.text).length
			if (chord === "Enter")
				return $.evolve({ picked: () => shown($.model.query.text)[$.model.current]?.id ?? null })
			const by = chord === "ArrowDown" || chord === "ctrl+j" ? 1 : -1
			return $.evolve({ current: (at) => (count === 0 ? 0 : (at + by + count) % count) })
		},
		Accepted: ($) =>
			$.evolve({
				query: (query) => TextField.set(query, query.text + completionOf(query.text)),
			}),
		LeftScope: ($) => $.evolve({ scope: () => null }),
		Picked: ($, { id }) => $.evolve({ picked: () => id }),
	},
	view: (h, model) =>
		h.sheet
			.open()
			.chrome("none")
			.placement("top")
			.width("wide")
			.children(
				h.searchField
					.appearance("bare")
					.placeholder("Search or enter address")
					.value(model.query)
					.completion(completionOf(model.query.text))
					.token(model.scope ?? undefined)
					.keys(["ArrowDown", "ArrowUp", "ctrl+j", "ctrl+k", "Enter"])
					.on("change", (edit) => CommandDemoMessage.Changed(edit))
					.on("key", ({ chord }) => CommandDemoMessage.Pressed({ chord }))
					.on("accept", () => CommandDemoMessage.Accepted())
					.on("clearToken", () => CommandDemoMessage.LeftScope()),
				h.list
					.role("listbox")
					.label("Results")
					.children(
						shown(model.query.text).map((each, at) =>
							h.item
								.key(each.id)
								.title(each.title)
								.detail(each.detail)
								.current(at === model.current)
								.on("press", () => CommandDemoMessage.Picked({ id: each.id })),
						),
					),
			),
})
