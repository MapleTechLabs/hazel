/**
 * The phone's theme: the user's `ThemePreference` (display mode, brand colour, gray palette, radius),
 * kept and drawn by the shell (`__native.shell.theme`, `Hazel/ThemeSettings.swift`).
 *
 * The tokens a customization changes are resolved here, by the same derivation the web applies as
 * CSS variables and the generator writes for the default theme (`@hazel/ui/theme`), and handed
 * to HazelUI as sRGB tables: the formula lives once, in TS.
 */
import type { ThemePreference } from "@hazel/shared-screens/app/requests"
import { ThemePreference as ThemePreferenceSchema } from "@hazel/shared-screens/app/requests"
import { getDefaultThemeCustomization } from "@hazel/shared-screens/lib/theme/presets"
import { resolveTheme } from "@hazel/ui/theme"
import { Effect, Option, Schema, Stream, SubscriptionRef } from "effect"
import { appShell, type ShellTheme } from "./shell"

/** The web's default: the system's appearance, the default preset. */
export const defaultThemePreference = (): ThemePreference => ({
	mode: "system",
	customization: getDefaultThemeCustomization(),
})

const PreferenceJson = Schema.fromJsonString(ThemePreferenceSchema)
const decodeStored = Schema.decodeUnknownOption(PreferenceJson)
const encodePreference = Schema.encodeSync(PreferenceJson)

/** The palette `preference` draws, as the shell reads it (`HazelTheme.Palette(json:)`). */
export const paletteJson = (preference: ThemePreference): string => {
	const resolved = resolveTheme(preference.customization)
	const colors: Record<string, ReadonlyArray<number>> = {}
	const round = (value: number) => Math.round(value * 1e6) / 1e6
	for (const [name, { light, dark }] of Object.entries(resolved.colors))
		colors[name] = [light.r, light.g, light.b, light.a, dark.r, dark.g, dark.b, dark.a].map(round)
	return JSON.stringify({ radiusScale: resolved.radiusScale, colors })
}

/** The shell's theme, absent where there is no shell (tests) or it draws only the default. */
const shellTheme = (): ShellTheme | undefined => {
	try {
		return appShell().theme
	} catch {
		return undefined
	}
}

const applyNative = (preference: ThemePreference) =>
	Effect.sync(() => shellTheme()?.apply(encodePreference(preference), paletteJson(preference)))

let current: SubscriptionRef.SubscriptionRef<ThemePreference> | undefined

/**
 * The preference, from the shell's store on first use. It is applied again then: the shell's kept
 * palette was resolved by the build that stored it, and this build's derivation may differ.
 */
const preferenceRef: Effect.Effect<SubscriptionRef.SubscriptionRef<ThemePreference>> = Effect.suspend(() => {
	if (current !== undefined) return Effect.succeed(current)
	const stored = Option.getOrElse(
		Option.flatMap(Option.fromNullishOr(shellTheme()?.stored()), decodeStored),
		defaultThemePreference,
	)
	return SubscriptionRef.make(stored).pipe(
		Effect.flatMap((made) => {
			if (current !== undefined) return Effect.succeed(current)
			current = made
			return applyNative(stored).pipe(Effect.as(made))
		}),
	)
})

/** The preference: `changes` emits the current one, then each set; `set` draws it, keeps it and emits. */
export interface ThemeStore {
	readonly changes: Stream.Stream<ThemePreference>
	readonly set: (preference: ThemePreference) => Effect.Effect<void>
}

export const themeStore: ThemeStore = {
	changes: Stream.unwrap(Effect.map(preferenceRef, SubscriptionRef.changes)),
	set: (preference) =>
		Effect.flatMap(preferenceRef, (ref) =>
			applyNative(preference).pipe(Effect.andThen(SubscriptionRef.set(ref, preference))),
		),
}
