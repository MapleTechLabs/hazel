// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * A route that only sends the visitor on (channel settings to their Overview tab, `/` and the
 * sign-in pages on a signed-in phone): `href` takes its place, so back skips it. Draws nothing.
 */
import { Subscription, UiSchema, View } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema, Stream } from "effect"
import { Navigate } from "./requests"

export const RedirectProps = Schema.Struct({ href: Schema.String })

const RedirectMessage = UiSchema.TaggedEnum({ Mounted: {} })

export const RedirectPage = Hazel.component({
	name: "Redirect",
	props: RedirectProps,
	model: Schema.Struct({}),
	message: RedirectMessage,
}).make({
	init: () => ({}),
	update: {
		Mounted: ($) => $.run(Navigate.make({ href: $.props.href, replace: true })),
	},
	// One message as the page mounts: the navigation runs once per target.
	subscriptions: ({ props }) => [
		Subscription.make("redirect", [props.href], () => Stream.make(RedirectMessage.Mounted())),
	],
	view: () => View.text(""),
})
