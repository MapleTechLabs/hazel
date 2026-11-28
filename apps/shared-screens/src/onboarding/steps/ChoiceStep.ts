// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The team size and role steps (today's `steps/choice.ts`, from `use-case-step.tsx` and
 * `role-step.tsx`): one pick among two-column cards; Continue waits for a pick and hands it to the
 * shell (`useCases: [size]` or `role`). A step visited again starts on its earlier answer.
 */
import { UiSchema } from "@effect/ui"
import type { IconName } from "@hazel/ui/vocabulary/options"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import { StepHeader, StepNavigation } from "../components/StepLayout"
import { type DataPatch, OnboardingStepEvents, type StepInput } from "./OnboardingStep"

export interface Choice {
	readonly id: string
	readonly label: string
	readonly description: string
	readonly icon: IconName
}

export const TEAM_SIZES: ReadonlyArray<Choice> = [
	{ id: "solo", label: "Just me", description: "Solo user or personal workspace", icon: "user-pending" },
	{ id: "small", label: "2-10 people", description: "Small team or startup", icon: "users" },
	{ id: "medium", label: "11-50 people", description: "Growing team", icon: "user-plus" },
	{ id: "large", label: "51-200 people", description: "Medium-sized company", icon: "office" },
	{ id: "xlarge", label: "201-1000 people", description: "Large organization", icon: "office" },
	{ id: "enterprise", label: "1000+ people", description: "Enterprise", icon: "office" },
]

export const ROLES: ReadonlyArray<Choice> = [
	{
		id: "developer",
		label: "Developer / Engineer",
		description: "Write code and build features",
		icon: "code",
	},
	{
		id: "designer",
		label: "Designer",
		description: "Create interfaces and experiences",
		icon: "paintbrush",
	},
	{ id: "pm", label: "Product Manager", description: "Define roadmap and requirements", icon: "cube" },
	{ id: "marketing", label: "Marketing", description: "Growth, campaigns, and content", icon: "megaphone" },
	{
		id: "sales",
		label: "Sales / Business Development",
		description: "Revenue and customer relationships",
		icon: "presentation",
	},
	{ id: "data", label: "Data / Analytics", description: "Insights, metrics, and analysis", icon: "chart" },
	{
		id: "leadership",
		label: "Leadership / Executive",
		description: "Strategy and decision making",
		icon: "rocket",
	},
	{
		id: "founder",
		label: "Founder / Entrepreneur",
		description: "Building and growing a business",
		icon: "lightbulb",
	},
	{ id: "other", label: "Other", description: "A different role or multiple roles", icon: "user" },
]

export const ChoiceKind = Schema.Literals(["teamSize", "role"])
export type ChoiceKind = typeof ChoiceKind.Type

const KINDS = {
	teamSize: {
		title: "How big is your team?",
		description: "This helps us optimize Hazel for your team size.",
		label: "Team size",
		choices: TEAM_SIZES,
		patch: (id: string): DataPatch => ({ useCases: [id] }),
	},
	role: {
		title: "What's your role?",
		description: "Help us tailor Hazel to your needs by selecting your primary role.",
		label: "Role",
		choices: ROLES,
		patch: (id: string): DataPatch => ({ role: id }),
	},
} as const

export const ChoiceFormMessage = UiSchema.TaggedEnum({
	Picked: { selected: Schema.Array(Schema.String) },
	PressedContinue: {},
	PressedBack: {},
})
export type ChoiceFormMessage = typeof ChoiceFormMessage.Type

const ChoiceFormDef = Hazel.component({
	name: "ChoiceForm",
	props: Schema.Struct({ kind: ChoiceKind, initial: Schema.NullOr(Schema.String) }),
	model: Schema.Struct({ selected: Schema.NullOr(Schema.String) }),
	message: ChoiceFormMessage,
	events: OnboardingStepEvents,
})

export const ChoiceForm = ChoiceFormDef.make({
	init: ($) => ({ selected: $.props.initial }),
	update: {
		Picked: ($, { selected }) => {
			const id = selected[0]
			return id === undefined ? $.model : $.evolve({ selected: () => id })
		},
		PressedContinue: ($) =>
			$.model.selected === null
				? $.model
				: $.emit(
						OnboardingStepEvents.Continued({
							patch: KINDS[$.props.kind].patch($.model.selected),
						}),
					),
		PressedBack: ($) => $.emit(OnboardingStepEvents.RequestedBack()),
	},
	view: (h, model) => {
		const kind = KINDS[h.props.kind]
		return h.stack.density("relaxed").children(
			StepHeader(h, { title: kind.title, description: kind.description }),
			// HAZEL-GAP(p4-choice-card-padding): today's cards pad `p-4`, the icon over the text.
			h.choiceGroup
				.label(kind.label)
				.labelHidden()
				.style("cards")
				.columns("2")
				.options(
					kind.choices.map((choice) => ({
						value: choice.id,
						label: choice.label,
						description: choice.description,
						icon: choice.icon,
					})),
				)
				.selected(model.selected === null ? [] : [model.selected])
				.on("change", ({ selected }) => ChoiceFormMessage.Picked({ selected })),
			StepNavigation(h, {
				onContinue: ChoiceFormMessage.PressedContinue(),
				onBack: ChoiceFormMessage.PressedBack(),
				canContinue: model.selected !== null,
			}),
		)
	},
})

const choiceStep =
	(kind: ChoiceKind) =>
	<Msg>(h: Hazel.H<Msg>, { data, continued, back }: StepInput<Msg>) =>
		ChoiceForm(h, {
			key: kind,
			props: { kind, initial: kind === "teamSize" ? (data.useCases[0] ?? null) : data.role },
			onEmit: {
				Continued: ({ patch }) => continued(patch),
				RequestedBack: () => back,
			},
		})

/** The creator flow's team size, kept as the member's `useCases`. */
export const TeamSizeStep = choiceStep("teamSize")
export const RoleStep = choiceStep("role")
