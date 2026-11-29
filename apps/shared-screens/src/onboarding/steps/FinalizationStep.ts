// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The last step (today's `handleFinalization`): it finishes onboarding as it opens. First
 * `user.finalizeOnboarding` (critical: a failure says why and offers "Try again"), then the answers
 * as the member's metadata (best effort: onboarding is already finished). Then the app starts over
 * at the workspace (a full load, so a cached `user.me` can't bounce the user back here), and the
 * answers kept for the import step's OAuth are dropped. A workspace made in the flow may not have
 * its membership yet: finishing then waits for it (a while), so the answers have a member to be
 * saved on.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import { OrganizationId, OrganizationMemberId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Schema, Stream } from "effect"
import { Reload } from "../../app/requests"
import { catchCommon, CommonReason, commonCopy } from "../../modals/feedback"
import { OnboardingAnswers } from "../answers"
import type { StepInput } from "./OnboardingStep"

/** What finishing saves, and where the app starts over. */
export const Completion = Schema.Struct({
	/** The membership the answers are saved on; none for a user with no workspace yet. */
	member: Schema.NullOr(Schema.Struct({ id: OrganizationMemberId, organizationId: OrganizationId })),
	role: Schema.NullOr(Schema.String),
	useCases: Schema.Array(Schema.String),
	/** Where the app starts over: the workspace's home, else the root. */
	home: Schema.String,
})
export type Completion = typeof Completion.Type

export const FinalizationProps = Schema.Struct({
	...Completion.fields,
	/**
	 * The workspace was made in this flow and its membership has not synced yet (`member` is `null`
	 * meanwhile): finishing waits for it, up to `MEMBER_WAIT`.
	 */
	awaitsMember: Schema.Boolean,
})
export type FinalizationProps = typeof FinalizationProps.Type

export const FinalizationModel = Schema.Struct({
	/** Finishing has run (at once, or when the awaited member arrived or the wait ran out). */
	hasStarted: Schema.Boolean,
	/** Set once finishing failed; "Try again" clears it and runs again. */
	failure: Schema.NullOr(CommonReason),
})
export type FinalizationModel = typeof FinalizationModel.Type

export const FinalizationMessage = UiSchema.TaggedEnum({
	/** The awaited member is here, or the wait for it ran out: finish with what there is. */
	EndedMemberWait: {},
	SucceededCompleteOnboarding: {},
	FailedCompleteOnboarding: { reason: CommonReason },
	PressedRetry: {},
})
export type FinalizationMessage = typeof FinalizationMessage.Type

/** `handleFinalization`: finalize first (critical), then the best-effort metadata. */
export class CompleteOnboarding extends Command.Service<CompleteOnboarding>()(
	"hazel/onboarding/CompleteOnboarding",
	{ args: Completion.fields, success: FinalizationMessage },
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return ({ member, role, useCases }) =>
				rpc("user.finalizeOnboarding", undefined).pipe(
					Effect.andThen(
						member === null
							? Effect.void
							: rpc("organizationMember.updateMetadata", {
									id: member.id,
									organizationId: member.organizationId,
									// A role is sent only when one was given.
									metadata: role === null ? { useCases } : { role, useCases },
								}).pipe(
									// Best effort: the answers are nice to have, and onboarding is already finished.
									Effect.ignore,
								),
					),
					Effect.as(FinalizationMessage.SucceededCompleteOnboarding()),
					// BOUNDARY: a failure reads as its common reason, never the server's text.
					catchCommon((reason) => FinalizationMessage.FailedCompleteOnboarding({ reason })),
				)
		}),
	)
}

/** Drops the answers kept across the import step's OAuth. */
export class ClearOnboardingAnswers extends Command.Service<ClearOnboardingAnswers>()(
	"hazel/onboarding/ClearOnboardingAnswers",
	{ args: {}, success: Component.Noop },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(OnboardingAnswers),
			(answers) => () => answers.clear.pipe(Effect.as(Component.noop)),
		),
	)
}

const FinalizationDef = Hazel.component({
	name: "Finalization",
	props: FinalizationProps,
	model: FinalizationModel,
	message: FinalizationMessage,
})

const complete = ({ member, role, useCases, home }: FinalizationProps) =>
	CompleteOnboarding.make({ member, role, useCases, home })

/**
 * How long finishing waits for a just-made workspace's membership. The answers are nice to have:
 * past this, onboarding finishes without them rather than keeping the user out of the app.
 */
export const MEMBER_WAIT = "8 seconds"

/** "Something went wrong. Please try again.": the reason's copy on one line. */
const failureLine = (reason: CommonReason) => {
	const copy = commonCopy(reason)
	return copy.description === undefined ? copy.title : `${copy.title}. ${copy.description}`
}

export const FinalizationNoDeps = FinalizationDef.make({
	init: ($) =>
		$.props.awaitsMember
			? $.set({ hasStarted: false, failure: null })
			: $.set({ hasStarted: true, failure: null }).run(complete($.props)),
	update: {
		EndedMemberWait: ($) =>
			$.model.hasStarted ? $.model : $.evolve({ hasStarted: () => true }).run(complete($.props)),
		SucceededCompleteOnboarding: ($) =>
			$.run(Reload.make({ href: $.props.home }), ClearOnboardingAnswers.make({})),
		FailedCompleteOnboarding: ($, { reason }) => $.evolve({ failure: () => reason }),
		PressedRetry: ($) =>
			$.model.failure === null ? $.model : $.evolve({ failure: () => null }).run(complete($.props)),
	},
	// Until finishing has run: the member arriving (the prop turns) ends the wait, else the clock does.
	subscriptions: ({ props, model }) =>
		model.hasStarted
			? []
			: [
					Subscription.make("memberWait", [props.awaitsMember], ([awaits]) =>
						awaits
							? Stream.fromEffect(
									Effect.sleep(MEMBER_WAIT).pipe(
										Effect.as(FinalizationMessage.EndedMemberWait()),
									),
								)
							: Stream.make(FinalizationMessage.EndedMemberWait()),
					),
				],
	// Setting up, or (after a failure) why it stopped and a way to try again: no spinner while failed.
	// Either stands in the middle of the flow's stage, between two spacers.
	view: (h, model) =>
		h.stack.key("finalization").children(
			h.spacer,
			model.failure === null
				? h.stack
						.key("finishing")
						.align("center")
						.entering()
						.children(
							h.progress.style("spinner").label("Finishing setup"),
							h.emptyState
								.title(
									h.props.member === null && !h.props.awaitsMember
										? "Getting things ready"
										: "Setting up your workspace",
								)
								.description("This only takes a moment."),
						)
				: h.stack
						.key("failed")
						.align("center")
						.children(
							h.emptyState
								.icon("warning")
								.title("We couldn't finish setting up")
								.description(failureLine(model.failure))
								.action(
									h.button
										.label("Try again")
										.on("press", FinalizationMessage.PressedRetry()),
								),
						),
			h.spacer,
		),
})

export const Finalization = FinalizationNoDeps.pipe(
	Component.provide(Layer.mergeAll(CompleteOnboarding.layer, ClearOnboardingAnswers.layer)),
)

/** The registry's entry (also `completed`, which shows the same while the app starts over). */
export const FinalizationStep = <Msg>(h: Hazel.H<Msg>, { flow, data }: StepInput<Msg>) => {
	const membership = flow.membership
	return Finalization(h, {
		key: "finalization",
		props: {
			// A workspace made in the flow has no member to save on until its membership has synced.
			awaitsMember: membership !== null && membership.memberId === null,
			member:
				membership === null || membership.memberId === null
					? null
					: { id: membership.memberId, organizationId: membership.organizationId },
			role: data.role,
			useCases: data.useCases,
			home: membership?.slug ? `/${membership.slug}` : "/",
		},
	})
}
