// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The app's own preferences as the phone keeps them: the theme (Appearance, onboarding's theme
 * step) and the notification sounds (Notifications). The web keeps both in its app model; the
 * phone's shell reads them from here and the app's `SetTheme` and `SetSoundSettings` requests
 * write them. Each stream starts with the current value, then every change.
 */
import { Context, type Effect, type Stream } from "effect"
import type { SoundSettings, ThemePreference } from "../app/requests"

export class PhonePreferences extends Context.Service<
	PhonePreferences,
	{
		readonly theme: Stream.Stream<ThemePreference>
		readonly setTheme: (preference: ThemePreference) => Effect.Effect<void>
		readonly sounds: Stream.Stream<SoundSettings>
		readonly setSounds: (settings: SoundSettings) => Effect.Effect<void>
	}
>()("hazel/phone/PhonePreferences") {}

/** One preference as a host keeps it: the current value then each change, and the way to change it. */
export interface PreferenceStore<A> {
	readonly changes: Stream.Stream<A>
	readonly set: (value: A) => Effect.Effect<void>
}
