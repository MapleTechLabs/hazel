// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/** What a customer tab asks of its page: copy a value (the page owns the clipboard and its toasts). */
import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

export const TabEvents = UiSchema.TaggedEnum({
	RequestedCopy: { text: Schema.String, label: Schema.String },
})
export type TabEvents = typeof TabEvents.Type
