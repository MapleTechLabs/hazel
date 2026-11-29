// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * A new account's onboarding on the phone, before it has a workspace (so before `PhoneShell`): the
 * shared flow with the app's theme as it changes (the theme step applies each pick) and the clock.
 * The flow keeps its step in its Model; the host ignores its in-app navigation, and the script
 * mounts the shell once the account's first workspace syncs.
 */
import { Subscription, UiSchema } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Duration, Schema, Stream } from "effect"
import { ThemePreference } from "../app/requests"
import { Session } from "../app/session"
import { OnboardingPage } from "../onboarding/pages/onboarding/OnboardingPage"
import { PhonePreferences } from "./preferences"

export const PhoneOnboardingProps = Schema.Struct({ session: Session })

const PhoneOnboardingModel = Schema.Struct({
	/** Null until the app's theme first arrives (`PhonePreferences`). */
	theme: Schema.NullOr(ThemePreference),
	nowMs: Schema.Finite,
})

const PhoneOnboardingMessage = UiSchema.TaggedEnum({
	ReceivedTheme: { theme: ThemePreference },
	Ticked: { nowMs: Schema.Finite },
})

/** How often the time zone step's clocks move on. */
const TICK = Duration.seconds(30)

export const PhoneOnboarding = Hazel.component({
	name: "PhoneOnboarding",
	props: PhoneOnboardingProps,
	model: PhoneOnboardingModel,
	message: PhoneOnboardingMessage,
}).make({
	init: () => ({ theme: null, nowMs: Date.now() }),
	update: {
		ReceivedTheme: ($, { theme }) => ({ ...$.model, theme }),
		Ticked: ($, { nowMs }) => ({ ...$.model, nowMs }),
	},
	subscriptions: () => [
		Subscription.make(
			"theme",
			Stream.unwrap(
				PhonePreferences.useSync(({ theme }) =>
					Stream.map(theme, (theme) => PhoneOnboardingMessage.ReceivedTheme({ theme })),
				),
			),
		),
		Subscription.make(
			"clock",
			Stream.tick(TICK).pipe(Stream.map(() => PhoneOnboardingMessage.Ticked({ nowMs: Date.now() }))),
		),
	],
	view: (h, model) =>
		model.theme === null
			? h.screen.surface("page").children(h.progress.style("spinner"))
			: OnboardingPage(h, {
					key: "onboarding",
					props: {
						session: h.props.session,
						urlStep: null,
						orgId: null,
						theme: model.theme,
						nowMs: model.nowMs,
					},
				}),
})
