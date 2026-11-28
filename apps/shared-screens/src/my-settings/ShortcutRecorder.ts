// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `ShortcutRecorder` (today's `keybinds/subscription.ts` and its key button): a web-only extension
 * that shows an action's key and, while `recording`, takes every key press before the app's own
 * hotkeys and the browser's, so a press of ⌘K records ⌘K. It reports the modifiers held (`held`),
 * the key that landed (`combo`), and a cancel (Escape alone, a press outside it, the window losing
 * focus). Elsewhere it falls back to a plain button showing the key.
 */
import { extension, type H } from "@hazel/ui/vocabulary/Hazel"
import { Schema } from "effect"
import { KeyCombo, MODIFIER_ORDER, Platform } from "../lib/keybindings/key-combo"

export const Modifiers = Schema.Array(Schema.Literals(MODIFIER_ORDER))
export type Modifiers = typeof Modifiers.Type

export const ShortcutRecorderExtension = extension({
	name: "ShortcutRecorder",
	props: Schema.Struct({
		/** The button's accessible name (what pressing it does). */
		label: Schema.String,
		/** The key's caps (`⌘`, `K`); none when the action has no key. */
		caps: Schema.Array(Schema.String),
		recording: Schema.Boolean,
		/** While recording: the caps of the modifiers held, shown live before the key lands. */
		held: Schema.Array(Schema.String),
		platform: Platform,
	}),
	events: {
		press: Schema.Struct({}),
		held: Schema.Struct({ modifiers: Modifiers }),
		combo: Schema.Struct({ combo: KeyCombo }),
		cancel: Schema.Struct({}),
	},
	platforms: ["web"],
})

export interface ShortcutRecorderOptions<Msg> {
	readonly key: string
	readonly label: string
	readonly caps: ReadonlyArray<string>
	readonly recording: boolean
	readonly held: ReadonlyArray<string>
	readonly platform: Platform
	readonly onPress: Msg
	readonly onHeld: (modifiers: Modifiers) => Msg
	readonly onCombo: (combo: KeyCombo) => Msg
	readonly onCancel: Msg
}

/** The key button; elsewhere than the web, a button naming the key. */
export const ShortcutRecorder = <Msg>(h: H<Msg>, options: ShortcutRecorderOptions<Msg>) =>
	h
		.extension(ShortcutRecorderExtension, {
			label: options.label,
			caps: options.caps,
			recording: options.recording,
			held: options.held,
			platform: options.platform,
		})
		.key(options.key)
		.on("press", () => options.onPress)
		.on("held", ({ modifiers }) => options.onHeld(modifiers))
		.on("combo", ({ combo }) => options.onCombo(combo))
		.on("cancel", () => options.onCancel)
		.fallback(
			h.button
				.label(options.caps.length === 0 ? "Not set" : options.caps.join(""))
				.variant("ghost")
				.size("small")
				.on("press", options.onPress),
		)
