/**
 * The onboarding flow: the step order of the creator and invited flows, the "Step N of M" numbers,
 * and what the finished steps collect. A creator with no workspace yet makes it in the flow (the
 * `workspace` step), so the steps after it (import, invitations) have one to act on.
 */
import { OrganizationId, OrganizationMemberId } from "@hazel/schema"
import { Schema } from "effect"

export const Step = Schema.Literals([
	"welcome",
	"profileInfo",
	"workspace",
	"useCases",
	"role",
	"timezoneSelection",
	"themeSelection",
	"import",
	"teamInvitation",
	"finalization",
	"completed",
])
export type Step = typeof Step.Type

export const UserType = Schema.Literals(["creator", "invited"])
export type UserType = typeof UserType.Type

export const Direction = Schema.Literals(["forward", "backward"])
export type Direction = typeof Direction.Type

/**
 * The user's first organization membership. `memberId` is `null` between the `workspace` step
 * creating the organization and its membership row syncing in.
 */
export const Membership = Schema.Struct({
	organizationId: OrganizationId,
	memberId: Schema.NullOr(OrganizationMemberId),
	name: Schema.String,
	slug: Schema.NullOr(Schema.String),
	/** Whether the user owns it: they made it (the creator flow), else they were invited. */
	isOwner: Schema.Boolean,
	logoUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
})
export type Membership = typeof Membership.Type

/** `OnboardingData`: what the finished steps collected, sent when onboarding finishes. */
export const OnboardingData = Schema.Struct({
	timezone: Schema.NullOr(Schema.String),
	useCases: Schema.Array(Schema.String),
	role: Schema.NullOr(Schema.String),
})
export type OnboardingData = typeof OnboardingData.Type

export const emptyData: OnboardingData = { timezone: null, useCases: [], role: null }

/**
 * The flow. `userType` and `createsWorkspace` are fixed when it starts, so its steps and their
 * numbers never change under the user; `membership` is kept current by the live query.
 */
export const Flow = Schema.Struct({
	userType: UserType,
	/** The user had no workspace when the flow started: the creator flow has the `workspace` step. */
	createsWorkspace: Schema.Boolean,
	membership: Schema.NullOr(Membership),
	browserTimezone: Schema.String,
})
export type Flow = typeof Flow.Type

/** What decides a flow's steps. */
export type FlowKind = Pick<Flow, "userType" | "createsWorkspace">

/** The web's `onboardingHref`: the step in the URL, with the organization it was opened for. */
export const onboardingHref = (orgId: OrganizationId | null, step: Step) =>
	orgId === null ? `/onboarding?step=${step}` : `/onboarding?orgId=${orgId}&step=${step}`

/** No workspace yet, or their own: the creator flow. Someone else's: they were invited. */
export const userTypeOf = (membership: Membership | null): UserType =>
	membership === null || membership.isOwner ? "creator" : "invited"

export const flowKindOf = (membership: Membership | null): FlowKind => ({
	userType: userTypeOf(membership),
	createsWorkspace: membership === null,
})

/** About the user first; a creator then sets the workspace up and brings the team in. */
const INVITED_FLOW: ReadonlyArray<Step> = [
	"welcome",
	"profileInfo",
	"role",
	"timezoneSelection",
	"themeSelection",
	"finalization",
]

const CREATOR_FLOW: ReadonlyArray<Step> = [
	"welcome",
	"profileInfo",
	"workspace",
	"useCases",
	"role",
	"timezoneSelection",
	"themeSelection",
	"import",
	"teamInvitation",
	"finalization",
]

const CREATOR_FLOW_IN_WORKSPACE = CREATOR_FLOW.filter((step) => step !== "workspace")

export const stepsOf = (kind: FlowKind): ReadonlyArray<Step> =>
	kind.userType === "invited"
		? INVITED_FLOW
		: kind.createsWorkspace
			? CREATOR_FLOW
			: CREATOR_FLOW_IN_WORKSPACE

/** The `?step=` value is honoured only when it belongs to the user's flow. */
export const stepFromUrl = (value: string | null, kind: FlowKind): Step | null =>
	stepsOf(kind).find((candidate) => candidate === value) ?? null

export const nextStep = (step: Step, kind: FlowKind): Step => {
	const flow = stepsOf(kind)
	const index = flow.indexOf(step)
	return index === -1 || index >= flow.length - 1 ? step : (flow[index + 1] ?? step)
}

export const previousStep = (step: Step, kind: FlowKind): Step | null => {
	const flow = stepsOf(kind)
	const index = flow.indexOf(step)
	return index <= 0 ? null : (flow[index - 1] ?? null)
}

/** Which way a move from `from` to `to` goes in the flow (an unknown step counts as forward). */
export const directionOf = (from: Step, to: Step, kind: FlowKind): Direction => {
	const flow = stepsOf(kind)
	return flow.indexOf(to) < flow.indexOf(from) ? "backward" : "forward"
}

/** The steps that ask something: all but the welcome and the finishing. */
const askingSteps = (kind: FlowKind) =>
	stepsOf(kind).filter((step) => step !== "welcome" && step !== "finalization")

/** How many steps ask something: what the welcome promises and the stepper counts. */
export const stepCountOf = (kind: FlowKind): number => askingSteps(kind).length

/** "Step N of M": where an asking step is among them; `null` for the welcome and the finishing. */
export const progressOf = (
	step: Step,
	kind: FlowKind,
): { readonly current: number; readonly total: number } | null => {
	const steps: ReadonlyArray<Step> = askingSteps(kind)
	const index = steps.indexOf(step)
	return index === -1 ? null : { current: index + 1, total: steps.length }
}
