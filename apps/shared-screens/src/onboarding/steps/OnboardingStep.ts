// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * What a step of the onboarding flow is to the shell (`pages/onboarding/OnboardingPage.ts`): a view
 * drawn inside the step's frame, given the flow and two messages, Continue and Back. A step with state
 * of its own is a component whose `OnboardingStepEvents` map to those two (`ProfileStep`).
 */
import { UiSchema, type View } from "@effect/ui"
import type { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import type { WorkspaceSuggestion } from "@hazel/domain/rpc"
import type { OrganizationId } from "@hazel/schema"
import type { ThemePreference } from "../../app/requests"
import type { Session } from "../../app/session"
import type { CreatedWorkspace } from "../../org/components/CreateWorkspace"
import type { Flow, OnboardingData, Step } from "../domain/OnboardingFlow"

/** The answers a step adds to `OnboardingData` as it continues (none: it collects nothing). */
export const DataPatch = Schema.Struct({
	timezone: Schema.optionalKey(Schema.NullOr(Schema.String)),
	useCases: Schema.optionalKey(Schema.Array(Schema.String)),
	role: Schema.optionalKey(Schema.NullOr(Schema.String)),
})
export type DataPatch = typeof DataPatch.Type

/** What a step component tells the shell. */
export const OnboardingStepEvents = UiSchema.TaggedEnum({
	/** Done with this step: the shell records `patch` and moves to the next. */
	Continued: { patch: DataPatch },
	RequestedBack: {},
})
export type OnboardingStepEvents = typeof OnboardingStepEvents.Type

export interface StepInput<Msg> {
	readonly flow: Flow
	readonly data: OnboardingData
	readonly session: Session
	/** The app's theme, which the theme step previews its picks on. */
	readonly theme: ThemePreference
	/** The app's clock (the time zone step's local times and sky). */
	readonly nowMs: number
	/** The route's `?orgId=`, the organization when the flow has no membership yet. */
	readonly orgId: OrganizationId | null
	/** The host a workspace's URL is shown under (`hazel.sh`). */
	readonly shareHost: string
	/** The company at the user's email domain, once looked up; `null` when there is none (yet). */
	readonly suggestion: WorkspaceSuggestion | null
	/** The shell's message for the workspace the `workspace` step made: the flow moves on with it. */
	readonly createdWorkspace: (workspace: CreatedWorkspace) => Msg
	/** The shell's message for Continue, with the step's answers. */
	readonly continued: (patch: DataPatch) => Msg
	readonly back: Msg
}

/** One step: what it draws inside the shell's frame. */
export type StepView = <Msg>(h: Hazel.H<Msg>, input: StepInput<Msg>) => View.Content<Msg, any>

/** Every step, by flow position (`registry.ts`). */
export type StepRegistry = { readonly [S in Step]: StepView }
