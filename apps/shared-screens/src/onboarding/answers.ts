/**
 * The answers kept across the import step's OAuth redirect (today's `onboarding/command.ts`). The
 * provider's consent comes back on a full page load, which would lose the answers only the flow holds
 * (time zone, team size, role, sent when onboarding finishes). The host's `KeyValueStore` keeps them
 * meanwhile (the web: the tab's session storage); a store that refuses just means answering again.
 */
import { Context, Effect, Layer, Option } from "effect"
import * as KeyValueStore from "effect/persistence/KeyValueStore"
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

/** The answers on the host's `KeyValueStore`, which should live as long as the tab. */
export const onboardingAnswersLayer = Layer.effect(
	OnboardingAnswers,
	Effect.map(Effect.service(KeyValueStore.KeyValueStore), (kv) => {
		const answers = KeyValueStore.toSchemaStore(kv, OnboardingData)
		return {
			read: answers.get(KEY).pipe(
				Effect.map(Option.getOrNull),
				Effect.catchTags({
					KeyValueStoreError: () => Effect.succeed(null),
					SchemaError: () => Effect.succeed(null),
				}),
			),
			store: (data) =>
				answers.set(KEY, data).pipe(
					Effect.catchTags({
						KeyValueStoreError: () => Effect.void,
						SchemaError: () => Effect.void,
					}),
				),
			clear: answers.remove(KEY).pipe(Effect.catchTag("KeyValueStoreError", () => Effect.void)),
		}
	}),
)
