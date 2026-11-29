// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/onboarding/setup-organization` (the deleted Foldkit `page/onboarding/setup-organization`): create
 * a workspace, centered. The form is the shared `CreateWorkspace`; a created workspace reloads the app.
 */
import { Component, UiSchema } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import { CreateOrganization, CreateWorkspace } from "../../../org/components/CreateWorkspace"

export const SetupOrganizationProps = Schema.Struct({
	/** The host the workspace URL is shown under (`hazel.sh`). */
	shareHost: Schema.String,
})
export type SetupOrganizationProps = typeof SetupOrganizationProps.Type

export const SetupOrganizationPageNoDeps = Hazel.component({
	name: "SetupOrganizationPage",
	props: SetupOrganizationProps,
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({}),
}).make({
	init: () => ({}),
	update: {},
	view: (h) =>
		h.screen
			.key("onboarding-setup-organization")
			.surface("centered")
			.title("Create your workspace")
			.subtitle("A workspace is where your team's channels and conversations live.")
			.children(CreateWorkspace(h, { key: "create", props: { shareHost: h.props.shareHost } })),
})

/** The page with `organization.create`; the host provides `HazelRpc`. */
export const SetupOrganizationPage = SetupOrganizationPageNoDeps.pipe(
	Component.provide(CreateOrganization.layer),
)
