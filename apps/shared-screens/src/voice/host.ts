/**
 * What a call's surfaces need of the app around them (`docs/voice-call-view.md`), apart from the
 * media (`media.ts`): where a join is asked for, the keys, the window, what is kept between pages,
 * the call's sounds and its ring. The web's is `apps/web/src/voice/host.ts`; the phone's is the iOS
 * app's `script/voice.ts`. A host without a thing gives the empty stream, or does nothing: a phone
 * has no push-to-talk key, and CallKit rings for it.
 */
import { ChannelId } from "@hazel/schema"
import { Context, Effect, Layer, Option, Schema, Stream } from "effect"
import { type VoiceCallGlance } from "../app/voice"
import { VoiceCue } from "./cues"
import type { RecordedKey, TalkSignal } from "./talk-key"

/**
 * What the app asks of the call: to join a channel's, or to show it in full. A host that shows the
 * call outside the app (the phone's call screen) also asks to leave it (hung up there, or a ring
 * answered there and hung up before the join finished) and to mute or unmute it (its mute button),
 * as if pressed in the call's own view.
 */
export const CallRequest = Schema.Union([
	Schema.TaggedStruct("JoinVoice", { channelId: ChannelId, name: Schema.String }),
	Schema.TaggedStruct("ShowVoiceCall", { channelId: ChannelId }),
	Schema.TaggedStruct("LeaveVoice", { channelId: ChannelId }),
	Schema.TaggedStruct("SetVoiceMuted", { muted: Schema.Boolean }),
])
export type CallRequest = typeof CallRequest.Type

/** Text the host keeps for the call; reading what was never written, or cannot be read, is none. */
export interface KeptText {
	readonly read: Effect.Effect<Option.Option<string>>
	/** Never fails: what could not be kept holds for this page only. */
	readonly write: (text: string) => Effect.Effect<void>
}

/** Who is ringing, as a ring outside the page shows it (the desktop app's own window). */
export interface RingCaller {
	readonly caller: string
	readonly subtitle: string
	readonly avatarUrl: string | null
}

export const RingAnswer = Schema.Literals(["accept", "decline", "ready", "fallback"])
export type RingAnswer = typeof RingAnswer.Type

export interface CallHostApi {
	/** `JoinVoice` and `ShowVoiceCall`, from wherever in the app they were pressed. */
	readonly requests: Stream.Stream<CallRequest>
	/** The push-to-talk key going down and up while the stream runs (`talk-key.ts`). */
	readonly talkSignals: (key: string) => Stream.Stream<TalkSignal>
	/** The next keys pressed, for binding the push-to-talk key. */
	readonly recordedKeys: Stream.Stream<RecordedKey>
	/** Whether the app's window has the focus: now, then each change. */
	readonly windowFocus: Stream.Stream<boolean>
	/** The user leaving the full view without a button: Escape, a link outside it. */
	readonly stageDismissals: Stream.Stream<void>
	/** The mic's settings (`settings.ts`), kept per device. */
	readonly settings: KeptText
	/** The call this tab last announced (`announce.ts`), kept across a reload of the tab. */
	readonly announced: KeptText
	/** Plays `cue` at `volume` (0 to 1); nothing where sound cannot start. */
	readonly playCue: (cue: VoiceCue, volume: number) => Effect.Effect<void>
	/** The call at a glance, for what shows it outside its own surfaces (`app/voice.ts`). */
	readonly reportPresence: (call: VoiceCallGlance | null) => Effect.Effect<void>
	/** The ringtone at `volume`, for as long as the stream runs. */
	readonly ringtone: (volume: number) => Stream.Stream<never>
	/** Read current native eligibility afresh on each poll and each user action. */
	readonly canOfferAnswer?: (channelId: ChannelId, startedAtMs: number) => Effect.Effect<boolean>
	/** A ring in a window of its own, and what was pressed there. Empty where there is none. */
	readonly ringWindow: (caller: RingCaller) => Stream.Stream<RingAnswer>
}

export class CallHost extends Context.Service<CallHost, CallHostApi>()("hazel/voice/CallHost") {}

const nothingKept: KeptText = { read: Effect.succeedNone, write: () => Effect.void }

/** A host with none of it: no requests, keys, sounds or ring, nothing kept. Tests start from it. */
export const quietCallHost: CallHostApi = {
	requests: Stream.empty,
	talkSignals: () => Stream.empty,
	recordedKeys: Stream.empty,
	windowFocus: Stream.make(true),
	stageDismissals: Stream.empty,
	settings: nothingKept,
	announced: nothingKept,
	playCue: () => Effect.void,
	reportPresence: () => Effect.void,
	ringtone: () => Stream.empty,
	ringWindow: () => Stream.empty,
}

export const quietCallHostLayer = Layer.succeed(CallHost, CallHost.of(quietCallHost))

/** The host's stream `of`, read when it runs. */
export const fromHost = <A>(of: (host: CallHostApi) => Stream.Stream<A>): Stream.Stream<A, never, CallHost> =>
	Stream.unwrap(Effect.map(Effect.service(CallHost), of))
