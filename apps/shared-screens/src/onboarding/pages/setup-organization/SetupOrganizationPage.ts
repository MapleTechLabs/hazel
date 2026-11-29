// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/onboarding/setup-organization`: create another workspace, outside the onboarding flow (the
 * organization picker's "Create a workspace"). The form is the shared `CreateWorkspace`, beside the
 * brand panel; the workspace it makes is loaded in full, so every query starts from it.
 */
import { Component, UiSchema } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import { Reload } from "../../../app/requests"
import { brandPanel } from "../../../auth/components/AuthFrame"
import {
	CreatedWorkspace,
	CreateOrganization,
	CreateWorkspace,
} from "../../../org/components/CreateWorkspace"

export const SetupOrganizationProps = Schema.Struct({
	/** The host the workspace URL is shown under (`hazel.sh`). */
	shareHost: Schema.String,
})
export type SetupOrganizationProps = typeof SetupOrganizationProps.Type

export const SetupOrganizationMessage = UiSchema.TaggedEnum({
	CreatedWorkspace: { workspace: CreatedWorkspace },
	/** The form's Back, which only a flow draws. */
	Ignored: {},
})
export type SetupOrganizationMessage = typeof SetupOrganizationMessage.Type

export const SetupOrganizationPageNoDeps = Hazel.component({
	name: "SetupOrganizationPage",
	props: SetupOrganizationProps,
	model: Schema.Struct({}),
	message: SetupOrganizationMessage,
}).make({
	init: () => ({}),
	update: {
		// A full load at the new workspace, so `user.me` and every query start from it.
		CreatedWorkspace: ($, { workspace }) => $.run(Reload.make({ href: `/${workspace.slug}` })),
		Ignored: ($) => $.model,
	},
	view: (h) =>
		h.screen
			.key("onboarding-setup-organization")
			.surface("centered")
			.title("Create a workspace")
			.subtitle("A home for a team's channels, people and history.")
			.aside(brandPanel(h, "One workspace for each team you work with. Switch between them any time."))
			.children(
				CreateWorkspace(h, {
					key: "create",
					props: { shareHost: h.props.shareHost },
					onEmit: {
						Created: ({ workspace }) => SetupOrganizationMessage.CreatedWorkspace({ workspace }),
						RequestedBack: () => SetupOrganizationMessage.Ignored(),
					},
				}),
			),
})

/** The page with `organization.create`; the host provides `HazelRpc` and the app's requests. */
export const SetupOrganizationPage = SetupOrganizationPageNoDeps.pipe(
	Component.provide(CreateOrganization.layer),
)
