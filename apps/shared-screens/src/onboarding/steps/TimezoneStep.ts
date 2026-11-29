// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The time zone step (today's `timezone/view.ts`): the globe over the UTC ribbon, a search across
 * every zone, "Detect my time zone", and the city cards. The pick starts as the zone chosen before
 * (Back), else the browser's; Continue saves it through `user.update`.
 */
import { Command, Component, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import { UserId } from "@hazel/schema"
import { Hazel, TextField } from "@hazel/ui/vocabulary/index"
import { Effect, Schema } from "effect"
import { ShowToast } from "../../app/requests"
import { Session } from "../../app/session"
import { CommonReason, copyOf, errorToast, reasonOf } from "../../modals/feedback"
import { StepHeader, StepNavigation } from "../components/StepLayout"
import { CITIES, cityFor, filterCities, timeIn } from "../domain/timezone"
import { TimezoneCities, TimezoneGlobe } from "../TimezoneGlobe"
import { OnboardingStepEvents, type StepInput } from "./OnboardingStep"

export const UpdateTimezoneFailure = Schema.Union([Schema.Literals(["UserNotFound"]), CommonReason])
export type UpdateTimezoneFailure = typeof UpdateTimezoneFailure.Type

export const TimezoneFormProps = Schema.Struct({
	session: Session,
	/** The browser's zone (`Intl`), "UTC" when it has none. */
	browserTimezone: Schema.String,
	/** The zone picked on an earlier visit to the step, if any. */
	initial: Schema.NullOr(Schema.String),
	nowMs: Schema.Finite,
})
export type TimezoneFormProps = typeof TimezoneFormProps.Type

export const TimezoneFormModel = Schema.Struct({
	selected: Schema.String,
	search: TextField.State,
	/** The offset under the pointer (ribbon or card), which the globe shows meanwhile. */
	hoveredOffset: Schema.NullOr(Schema.Finite),
	/** "Detect my time zone" was pressed: the button names the detected city while it is picked. */
	detectionAttempted: Schema.Boolean,
	isSubmitting: Schema.Boolean,
})
export type TimezoneFormModel = typeof TimezoneFormModel.Type

export const TimezoneFormMessage = UiSchema.TaggedEnum({
	ChangedSearch: { payload: TextField.ChangePayload },
	PickedCity: { timezone: Schema.String },
	PickedOffset: { offset: Schema.Finite },
	HoveredOffset: { offset: Schema.NullOr(Schema.Finite) },
	PressedDetect: {},
	PressedContinue: {},
	PressedBack: {},
	SucceededUpdateTimezone: { timezone: Schema.String },
	FailedUpdateTimezone: { reason: UpdateTimezoneFailure },
})
export type TimezoneFormMessage = typeof TimezoneFormMessage.Type

/** The step's zone, through `user.update`. */
export class UpdateTimezone extends Command.Service<UpdateTimezone>()("hazel/onboarding/UpdateTimezone", {
	args: { userId: UserId, timezone: Schema.String },
	success: TimezoneFormMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const rpc = yield* HazelRpc
			return ({ userId, timezone }) =>
				rpc("user.update", { id: userId, timezone }).pipe(
					Effect.as(TimezoneFormMessage.SucceededUpdateTimezone({ timezone })),
					Effect.catchTags({
						UserNotFoundError: () =>
							Effect.succeed(
								TimezoneFormMessage.FailedUpdateTimezone({ reason: "UserNotFound" }),
							),
					}),
					// BOUNDARY: every other failure reads as its common reason, never the server's text.
					Effect.catchCause((cause) =>
						Effect.succeed(TimezoneFormMessage.FailedUpdateTimezone({ reason: reasonOf(cause) })),
					),
				)
		}),
	)
}

const failureToast = (reason: UpdateTimezoneFailure) =>
	errorToast(
		copyOf(reason, {
			UserNotFound: {
				title: "User not found",
				description: "Your account could not be found. Please try signing in again.",
			},
		}),
	)

const TimezoneFormDef = Hazel.component({
	name: "TimezoneForm",
	props: TimezoneFormProps,
	model: TimezoneFormModel,
	message: TimezoneFormMessage,
	events: OnboardingStepEvents,
	// After Back, a save that was in flight is not running any more.
	restore: (model) => ({ ...model, isSubmitting: false }),
})

export const TimezoneFormNoDeps = TimezoneFormDef.make({
	init: ($) => ({
		selected: $.props.initial ?? $.props.browserTimezone,
		search: TextField.empty,
		hoveredOffset: null,
		detectionAttempted: false,
		isSubmitting: false,
	}),
	update: {
		ChangedSearch: ($, { payload }) => $.evolve({ search: (state) => TextField.changed(state, payload) }),
		PickedCity: ($, { timezone }) => $.evolve({ selected: () => timezone }),
		// The ribbon picks the first curated city at that offset.
		PickedOffset: ($, { offset }) => {
			const city = CITIES.find((candidate) => candidate.offset === offset)
			return city === undefined ? $.model : $.evolve({ selected: () => city.timezone })
		},
		HoveredOffset: ($, { offset }) => $.evolve({ hoveredOffset: () => offset }),
		PressedDetect: ($) =>
			$.evolve({ detectionAttempted: () => true, selected: () => $.props.browserTimezone }),
		PressedContinue: ($) => {
			const userId = $.props.session.user?.id
			return $.model.isSubmitting || userId === undefined
				? $.model
				: $.evolve({ isSubmitting: () => true }).run(
						UpdateTimezone.make({ userId, timezone: $.model.selected }),
					)
		},
		PressedBack: ($) => ($.model.isSubmitting ? $.model : $.emit(OnboardingStepEvents.RequestedBack())),
		SucceededUpdateTimezone: ($, { timezone }) =>
			$.model.isSubmitting
				? $.evolve({ isSubmitting: () => false }).emit(
						OnboardingStepEvents.Continued({ patch: { timezone } }),
					)
				: $.model,
		FailedUpdateTimezone: ($, { reason }) =>
			$.evolve({ isSubmitting: () => false }).run(ShowToast.make({ toast: failureToast(reason) })),
	},
	view: (h, model) => {
		const { browserTimezone, nowMs } = h.props
		const selectedCity = cityFor(model.selected, nowMs)
		const isDetectedSelected = model.detectionAttempted && browserTimezone === model.selected
		const cities = filterCities(model.search.text, browserTimezone, nowMs)
		return h.stack.density("relaxed").children(
			StepHeader(h, {
				title: "Where are you located?",
				description:
					"Your teammates will see your local time, making it easier to communicate across time zones",
			}),
			TimezoneGlobe(h, {
				nowMs,
				activeOffset: model.hoveredOffset ?? selectedCity.offset,
				selectedOffset: selectedCity.offset,
				onPickOffset: (offset) => TimezoneFormMessage.PickedOffset({ offset }),
				onHoverOffset: (offset) => TimezoneFormMessage.HoveredOffset({ offset }),
			}),
			h.stack
				.axis("horizontal")
				.align("center")
				.density("cozy")
				.children(
					h.searchField
						.key("search")
						.placeholder("Search time zones...")
						.value(model.search)
						.on("change", (payload) => TimezoneFormMessage.ChangedSearch({ payload })),
					h.button
						.key("detect")
						.label(
							isDetectedSelected
								? `Detected: ${cityFor(browserTimezone, nowMs).name}`
								: "Detect my time zone",
						)
						.icon("map-pin")
						.variant(isDetectedSelected ? "primary" : "outline")
						.on("press", TimezoneFormMessage.PressedDetect()),
				),
			cities.length === 0
				? h.emptyState
						.key("none")
						.title("No time zones match")
						.description("Try a city, country or a name like Europe/Berlin.")
				: TimezoneCities(h, {
						cities: cities.map((city) => ({
							timezone: city.timezone,
							name: city.name,
							country: city.country,
							offset: city.offset,
							time: timeIn(city.timezone, nowMs),
						})),
						selected: model.selected,
						detected: browserTimezone,
						onPick: (timezone) => TimezoneFormMessage.PickedCity({ timezone }),
						onHoverOffset: (offset) => TimezoneFormMessage.HoveredOffset({ offset }),
					}),
			StepNavigation(h, {
				onContinue: TimezoneFormMessage.PressedContinue(),
				onBack: TimezoneFormMessage.PressedBack(),
				isLoading: model.isSubmitting,
			}),
		)
	},
})

export const TimezoneForm = TimezoneFormNoDeps.pipe(Component.provide(UpdateTimezone.layer))

/** The registry's entry: the component, its events mapped to the shell's Continue and Back. */
export const TimezoneStep = <Msg>(h: Hazel.H<Msg>, input: StepInput<Msg>) =>
	TimezoneForm(h, {
		key: "timezone",
		props: {
			session: input.session,
			browserTimezone: input.flow.browserTimezone || "UTC",
			initial: input.data.timezone,
			nowMs: input.nowMs,
		},
		onEmit: {
			Continued: ({ patch }) => input.continued(patch),
			RequestedBack: () => input.back,
		},
	})
