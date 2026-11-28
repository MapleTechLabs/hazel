/**
 * The answers kept across the import step's OAuth redirect (today's `onboarding/command.ts`). The
 * provider's consent comes back on a full page load, which would lose the answers only the flow holds
 * (time zone, team size, role, sent when onboarding finishes). The host keeps them meanwhile (the web:
 * sessionStorage); storage being unavailable just means answering again.
 */
import { Context, Effect, Layer, Option, Schema } from "effect"
import { OnboardingData } from "./domain/OnboardingFlow"

export class OnboardingAnswers extends Context.Service<
	OnboardingAnswers,
	{
		readonly read: Effect.Effect<OnboardingData | null>
		readonly store: (data: OnboardingData) => Effect.Effect<void>
		readonly clear: Effect.Effect<void>
	}
>()("hazel/onboarding/OnboardingAnswers") {}

const KEY = "hazel:onboarding:answers"
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(OnboardingData))

/** The tab's sessionStorage, where there is one; every access may throw (private mode). */
const storage = (): Storage | undefined =>
	(globalThis as { readonly sessionStorage?: Storage }).sessionStorage

export const onboardingAnswersLayer = Layer.succeed(OnboardingAnswers, {
	read: Effect.sync(() => {
		try {
			const raw = storage()?.getItem(KEY) ?? null
			return raw === null ? null : Option.getOrNull(decode(raw))
		} catch {
			return null
		}
	}),
	store: (data) =>
		Effect.sync(() => {
			try {
				storage()?.setItem(KEY, JSON.stringify(data))
			} catch {
				// Blocked storage: nothing kept.
			}
		}),
	clear: Effect.sync(() => {
		try {
			storage()?.removeItem(KEY)
		} catch {
			// Nothing to clear.
		}
	}),
})
