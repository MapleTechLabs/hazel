// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The team size and role steps: one pick among short cards, three to a row; Continue waits for a
 * pick and hands it to the shell (`useCases: [size]` or `role`). A step visited again starts on its
 * earlier answer.
 */
import { UiSchema } from "@effect/ui"
import type { IconName } from "@hazel/ui/vocabulary/options"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import { StepFrame } from "../components/StepLayout"
import { type DataPatch, OnboardingStepEvents, type StepInput } from "./OnboardingStep"

export interface Choice {
	readonly id: string
	readonly label: string
	readonly icon?: IconName
}

/** The ids are what the member's metadata keeps (`useCases`), so they stay as they were. */
export const TEAM_SIZES: ReadonlyArray<Choice> = [
	{ id: "solo", label: "Just me" },
	{ id: "small", label: "2–10" },
	{ id: "medium", label: "11–50" },
	{ id: "large", label: "51–200" },
	{ id: "xlarge", label: "201–1,000" },
	{ id: "enterprise", label: "1,000+" },
]

export const ROLES: ReadonlyArray<Choice> = [
	{ id: "developer", label: "Engineering", icon: "code" },
	{ id: "designer", label: "Design", icon: "paintbrush" },
	{ id: "pm", label: "Product", icon: "cube" },
	{ id: "marketing", label: "Marketing", icon: "megaphone" },
	{ id: "sales", label: "Sales", icon: "presentation" },
	{ id: "data", label: "Data", icon: "chart" },
	{ id: "leadership", label: "Leadership", icon: "rocket" },
	{ id: "founder", label: "Founder", icon: "lightbulb" },
	{ id: "other", label: "Other", icon: "user" },
]

export const ChoiceKind = Schema.Literals(["teamSize", "role"])
export type ChoiceKind = typeof ChoiceKind.Type

const KINDS = {
	teamSize: {
		title: "How big is your team?",
		description: "Count everyone who will use the workspace. A rough number is fine.",
		label: "Team size",
		choices: TEAM_SIZES,
		patch: (id: string): DataPatch => ({ useCases: [id] }),
	},
	role: {
		title: "What do you do?",
		description: "Pick the one closest to your work. It helps us tailor Hazel to you.",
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
		return StepFrame(
			h,
			{
				key: h.props.kind,
				header: { title: kind.title, description: kind.description },
				navigation: {
					onContinue: ChoiceFormMessage.PressedContinue(),
					onBack: ChoiceFormMessage.PressedBack(),
					canContinue: model.selected !== null,
				},
			},
			h.choiceGroup
				.key("choices")
				.label(kind.label)
				.labelHidden()
				.style("cards")
				.columns("3")
				.options(
					kind.choices.map((choice) =>
						choice.icon === undefined
							? { value: choice.id, label: choice.label }
							: { value: choice.id, label: choice.label, icon: choice.icon },
					),
				)
				.selected(model.selected === null ? [] : [model.selected])
				.on("change", ({ selected }) => ChoiceFormMessage.Picked({ selected })),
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
