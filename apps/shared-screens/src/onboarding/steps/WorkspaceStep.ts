// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The workspace step (the creator flow, for a user with no workspace yet): the shared create form
 * (`org/components/CreateWorkspace.ts`) as a step, started from the company at the user's email
 * domain when one is known (`suggestion`). The workspace it makes is the flow's from then
 * on, so the import and invite steps have one to act on. Back on the step afterwards, it shows
 * what was made: a workspace is created once.
 */
import { Component } from "@effect/ui"
import type { Hazel } from "@hazel/ui/vocabulary/index"
import { initialsOf } from "../../activity/format"
import { CreateOrganization, CreateWorkspace, workspaceUrl } from "../../org/components/CreateWorkspace"
import { StepFrame } from "../components/StepLayout"
import type { Membership } from "../domain/OnboardingFlow"
import type { StepInput } from "./OnboardingStep"

const created = <Msg>(
	h: Hazel.H<Msg>,
	workspace: Membership,
	{ shareHost, continued, back }: StepInput<Msg>,
) =>
	StepFrame(
		h,
		{
			key: "workspace-created",
			header: {
				title: "Your workspace is ready",
				description: "You can rename it or change its URL any time in settings.",
			},
			navigation: { onContinue: continued({}), onBack: back },
		},
		h.frame
			.key("workspace")
			.surface("flush")
			.children(
				h.item
					.title(workspace.name)
					.subtitle(workspace.slug === null ? undefined : workspaceUrl(shareHost, workspace.slug))
					.leadingSize("large")
					.leading(
						h.avatar
							.name(workspace.name)
							.initials(initialsOf(workspace.name))
							.src(workspace.logoUrl ?? undefined)
							.size("medium"),
					)
					.trailing(h.badge.label("Created").tone("success").pill()),
			),
	)

/** The form with `organization.create`; the host provides `HazelRpc`. */
export const WorkspaceForm = CreateWorkspace.pipe(Component.provide(CreateOrganization.layer))

export const WorkspaceStep = <Msg>(h: Hazel.H<Msg>, input: StepInput<Msg>) =>
	input.flow.membership === null
		? WorkspaceForm(h, {
				key: "workspace",
				props: { shareHost: input.shareHost, inFlow: true, suggestion: input.suggestion },
				onEmit: {
					Created: ({ workspace }) => input.createdWorkspace(workspace),
					RequestedBack: () => input.back,
				},
			})
		: created(h, input.flow.membership, input)
