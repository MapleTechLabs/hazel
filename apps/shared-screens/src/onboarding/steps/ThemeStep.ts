// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The theme step (today's `steps/theme.ts`): the brand colour swatches and the display modes, the
 * same pickers as my settings' Appearance (`my-settings/ThemePreview.ts`). The theme is the app's
 * (the `theme` prop); a pick goes to the app as `SetTheme`, so the whole app previews it at once.
 */
import { UiSchema } from "@effect/ui"
import { Theme } from "@hazel/domain/models"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import { SetTheme, ThemePreference } from "../../app/requests"
import { BrandColorChoice, DisplayModeChoice, ThemeMode } from "../../my-settings/ThemePreview"
import { StepHeader, StepNavigation } from "../components/StepLayout"
import { OnboardingStepEvents, type StepInput } from "./OnboardingStep"

export const ThemeFormMessage = UiSchema.TaggedEnum({
	SelectedBrandColor: { hex: Theme.HexColor },
	SelectedMode: { mode: ThemeMode },
	PressedContinue: {},
	PressedBack: {},
})
export type ThemeFormMessage = typeof ThemeFormMessage.Type

const ThemeFormDef = Hazel.component({
	name: "ThemeForm",
	props: Schema.Struct({ theme: ThemePreference }),
	model: Schema.Struct({}),
	message: ThemeFormMessage,
	events: OnboardingStepEvents,
})

/** A picker's section: its name, the line that says what it changes, and the picker, evenly apart. */
const section = <Msg>(h: Hazel.H<Msg>, title: string, description: string, picker: unknown) =>
	h.stack.children(
		h.text.role("label").children(title),
		h.text.role("label").tone("muted").children(description),
		picker as never,
	)

export const ThemeForm = ThemeFormDef.make({
	init: () => ({}),
	update: {
		SelectedBrandColor: ($, { hex }) =>
			$.run(
				SetTheme.make({
					preference: {
						...$.props.theme,
						customization: { ...$.props.theme.customization, primary: hex },
					},
				}),
			),
		SelectedMode: ($, { mode }) => $.run(SetTheme.make({ preference: { ...$.props.theme, mode } })),
		PressedContinue: ($) => $.emit(OnboardingStepEvents.Continued({ patch: {} })),
		PressedBack: ($) => $.emit(OnboardingStepEvents.RequestedBack()),
	},
	view: (h) => {
		const { theme } = h.props
		return h.stack.density("relaxed").children(
			StepHeader(h, {
				title: "Choose your theme",
				description: "Customize how Hazel looks and feels for you",
			}),
			section(
				h,
				"Brand color",
				"Select your preferred accent color",
				BrandColorChoice(h, {
					primary: theme.customization.primary,
					onSelect: (hex) => ThemeFormMessage.SelectedBrandColor({ hex }),
				}),
			),
			h.divider,
			// HAZEL-GAP(p4-choice-image-card): today's mode cards are the bare illustrations, three in a row.
			section(
				h,
				"Display preference",
				"Switch between light and dark modes",
				DisplayModeChoice(h, {
					mode: theme.mode,
					onSelect: (mode) => ThemeFormMessage.SelectedMode({ mode }),
				}),
			),
			StepNavigation(h, {
				onContinue: ThemeFormMessage.PressedContinue(),
				onBack: ThemeFormMessage.PressedBack(),
			}),
		)
	},
})

/** The registry's entry: the component, its events mapped to the shell's Continue and Back. */
export const ThemeStep = <Msg>(h: Hazel.H<Msg>, { theme, continued, back }: StepInput<Msg>) =>
	ThemeForm(h, {
		key: "theme",
		props: { theme },
		onEmit: {
			Continued: ({ patch }) => continued(patch),
			RequestedBack: () => back,
		},
	})
