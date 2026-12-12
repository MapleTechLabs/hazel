/**
 * The mic's settings that outlive the page: what cleans it, when it sends, and the push-to-talk key.
 * Kept per browser in `localStorage`: a laptop's mic and a desk's want different things, and a key
 * is a keyboard's. Storage that is blocked or full (private mode) leaves the defaults, for this
 * page only.
 *
 * The noise choice is kept as it was made. A Krisp choice is read for the call's server when a call
 * starts (`noiseWanted`): where Krisp cannot run it is Hazel's own filter, and the choice is not
 * rewritten, so it is Krisp again on a server that has it.
 */
import { detectPlatform } from "@hazel/shared-screens/lib/keybindings/key-combo"
import { Option, Schema } from "effect"
import { InputMode, NoiseMode } from "@hazel/shared-screens/voice/protocol"
import { canBindTalkKey, defaultTalkKey } from "./talk-key"

export const VoiceSettings = Schema.Struct({
	noise: NoiseMode,
	inputMode: InputMode,
	/** 0 to 1 on the meter's scale; null is automatic. */
	sensitivity: Schema.NullOr(Schema.Finite),
	/** The push-to-talk key, a `KeyboardEvent.code`. */
	talkKey: Schema.String,
})
export type VoiceSettings = typeof VoiceSettings.Type

const KEY = "hazel.voice.settings"

/** Each field apart, so a value this build does not know loses only itself. */
const Stored = Schema.fromJsonString(
	Schema.Struct({
		noise: Schema.optional(Schema.Unknown),
		inputMode: Schema.optional(Schema.Unknown),
		sensitivity: Schema.optional(Schema.Unknown),
		talkKey: Schema.optional(Schema.Unknown),
	}),
)
const decodeStored = Schema.decodeUnknownOption(Stored)
const encode = Schema.encodeSync(Schema.fromJsonString(VoiceSettings))
const noiseOf = Schema.decodeUnknownOption(NoiseMode)
const inputModeOf = Schema.decodeUnknownOption(InputMode)

/**
 * Krisp, an open mic, no gate. Krisp runs on LiveKit Cloud in a browser that can; elsewhere the
 * choice runs Hazel's own filter (`noiseWanted`), so the default is the best each place has.
 */
export const defaultVoiceSettings = (): VoiceSettings => ({
	noise: "krisp",
	inputMode: "voice",
	sensitivity: null,
	talkKey: defaultTalkKey(detectPlatform()),
})

/** What `text` (the stored JSON) says, over the defaults; anything it does not say well is the default's. */
export const settingsOf = (text: string | null, defaults: VoiceSettings): VoiceSettings => {
	const stored = Option.getOrUndefined(decodeStored(text))
	if (stored === undefined) return defaults
	const { sensitivity, talkKey } = stored
	return {
		noise: Option.getOrElse(noiseOf(stored.noise), () => defaults.noise),
		inputMode: Option.getOrElse(inputModeOf(stored.inputMode), () => defaults.inputMode),
		sensitivity:
			typeof sensitivity === "number" && Number.isFinite(sensitivity)
				? Math.min(1, Math.max(0, sensitivity))
				: defaults.sensitivity,
		talkKey: typeof talkKey === "string" && canBindTalkKey(talkKey) ? talkKey : defaults.talkKey,
	}
}

export const loadVoiceSettings = (): VoiceSettings => {
	const defaults = defaultVoiceSettings()
	try {
		return settingsOf(globalThis.localStorage?.getItem(KEY) ?? null, defaults)
	} catch {
		// Storage the browser refuses to read.
		return defaults
	}
}

export const saveVoiceSettings = (settings: VoiceSettings): void => {
	try {
		globalThis.localStorage?.setItem(KEY, encode(settings))
	} catch {
		// Blocked or full: the settings hold for this page.
	}
}
