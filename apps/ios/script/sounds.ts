/**
 * Notification sounds on the phone: the settings My settings > Notifications edits, kept by the
 * shell (`NotificationSounds`, `Shared/NotificationSounds.swift`, in UserDefaults) so they outlive a
 * relaunch and the shell's foreground push presentation plays by them, and the page's previews.
 * Defaults and codec are the web's (`web/src/notification-sound.ts`).
 */
import type { SoundSettings } from "@hazel/shared-screens/app/requests"
import {
	DEFAULT_SOUND_SETTINGS,
	SoundSettings as SoundSettingsSchema,
} from "@hazel/shared-screens/app/requests"
import { NotificationPreviews } from "@hazel/shared-screens/my-settings/platform"
import { Effect, Layer, Option, Schema, Stream, SubscriptionRef } from "effect"
import type { PreferenceStore } from "@hazel/shared-screens/phone/preferences"
import { appShell, type ShellSounds } from "./shell"

const SoundSettingsJson = Schema.fromJsonString(SoundSettingsSchema)
const decode = Schema.decodeUnknownOption(SoundSettingsJson)
const encode = Schema.encodeSync(SoundSettingsJson)

const shellSounds = (): ShellSounds | undefined => appShell().sounds

/** What the shell keeps, else the defaults (a first launch, or settings it can no longer read). */
const stored = (): SoundSettings => {
	const json = shellSounds()?.settings() ?? null
	return json === null
		? DEFAULT_SOUND_SETTINGS
		: Option.getOrElse(decode(json), () => DEFAULT_SOUND_SETTINGS)
}

/** One ref for the script's life, read from the shell the first time it is used. */
const settingsRef: Effect.Effect<SubscriptionRef.SubscriptionRef<SoundSettings>> = Effect.runSync(
	Effect.cached(Effect.suspend(() => SubscriptionRef.make(stored()))),
)

export const soundStore: PreferenceStore<SoundSettings> = {
	changes: Stream.unwrap(Effect.map(settingsRef, SubscriptionRef.changes)),
	set: (settings) =>
		Effect.gen(function* () {
			const ref = yield* settingsRef
			yield* Effect.sync(() => shellSounds()?.setSettings(encode(settings)))
			yield* SubscriptionRef.set(ref, settings)
		}),
}

/** The settings now, for what plays by them outside a stream (the call's cues, `./voice`). */
export const soundSettingsNow = (): SoundSettings =>
	Effect.runSync(Effect.flatMap(settingsRef, SubscriptionRef.get))

export const notificationPreviewsLayer: Layer.Layer<NotificationPreviews> = Layer.succeed(
	NotificationPreviews,
	{
		testSound: Effect.sync(() => shellSounds()?.testSound()),
		testNotification: Effect.suspend(() => {
			const sounds = shellSounds()
			if (sounds === undefined) return Effect.succeed(false)
			return Effect.callback<boolean>((resume) => {
				sounds.testNotification((shown) => resume(Effect.succeed(shown)))
			})
		}),
	},
)
