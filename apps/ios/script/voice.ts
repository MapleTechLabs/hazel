/**
 * The phone's half of the shared call (`@hazel/shared-screens/voice`): `CallMedia` on LiveKit's Swift
 * SDK, through the shell (`__native.shell.voice`, `Hazel/Voice/VoiceBridge.swift`), and `CallHost` on
 * the phone (the system's call screen, the app's sounds, what is kept between launches). The call
 * itself, its decisions and its screens are the shared `VoiceCall`, `VoicePanel` and `VoiceStage`.
 *
 * The shell runs one LiveKit session at a time and reports each change as a JSON snapshot
 * (`VoiceSession.Snapshot`); a session here is the stream of what those snapshots say. CallKit is the
 * shell's: it names the call from `VoiceStart` (`systemCallName`), and what is pressed in the
 * system's call screen comes back as the host's requests (`LeaveVoice`, `SetVoiceMuted`), as is a
 * call tapped in Recents or a ring answered there (`JoinVoice`).
 */
import { KeyValue } from "@hazel/client-data/platform"
import type { VoiceCredentials } from "@hazel/domain/rpc"
import { ChannelId as ChannelIdSchema, type ChannelId } from "@hazel/schema"
import { type VoiceCallGlance, VoicePresence } from "@hazel/shared-screens/app/voice"
import { CallHost, type CallRequest, type KeptText } from "@hazel/shared-screens/voice/host"
import { CallJoinError, CallMedia } from "@hazel/shared-screens/voice/media"
import {
	MediaFailure,
	noiseWanted,
	type VoiceControl,
	type VoiceDevices,
	type VoiceEvent,
	VoiceMedia,
	VoicePeer,
	VoiceQuality,
	type VoiceStart,
} from "@hazel/shared-screens/voice/protocol"
import {
	Cause,
	Context,
	Duration,
	Effect,
	Layer,
	Match,
	Option,
	PubSub,
	Queue,
	Result,
	Schedule,
	Schema,
	Stream,
	SubscriptionRef,
} from "effect"
import { appShell, type ShellVoice } from "./shell"

/** Where the call plays, as the shell lists it (`CallAudio.Output`). */
const NativeOutput = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	kind: Schema.Literals(["speaker", "receiver", "bluetooth", "wired"]),
})

/** A peer as the shell reports it: Swift leaves a nil out. */
const NativePeer = Schema.Struct({
	...VoicePeer.fields,
	avatarUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
	cameraTrack: Schema.optionalKey(Schema.NullOr(Schema.String)),
	screenTrack: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

/** What the shell reports (`VoiceSession.Snapshot`); a key it leaves out is null. */
const NativeSnapshot = Schema.fromJsonString(
	Schema.Struct({
		phase: Schema.Literals(["connecting", "connected", "reconnecting", "disconnected"]),
		/** Why it is `disconnected`: `left`, `ended`, `failed`, `lost`, `removed`. */
		reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
		peers: Schema.Array(NativePeer),
		outputs: Schema.Array(NativeOutput),
		output: Schema.optionalKey(Schema.NullOr(Schema.String)),
		micDenied: Schema.Boolean,
		controlFailure: Schema.optionalKey(
			Schema.Struct({
				control: Schema.Literals(["mute", "unmute"]),
				isMuted: Schema.Boolean,
				isDeafened: Schema.Boolean,
			}),
		),
		quality: Schema.optionalKey(Schema.NullOr(VoiceQuality)),
		/** A camera or a screen share that would not start (`VoiceSession.failure`), on the snapshot after it. */
		failure: Schema.optionalKey(
			Schema.NullOr(Schema.Struct({ media: VoiceMedia, reason: MediaFailure })),
		),
		/** The system's call screen pressed mute: decided by the call, as its own button. */
		ask: Schema.optionalKey(Schema.NullOr(Schema.Literals(["mute", "unmute"]))),
	}),
)
export type NativeSnapshot = typeof NativeSnapshot.Type
const decodeSnapshot = Schema.decodeUnknownOption(NativeSnapshot)

/** The peers of a snapshot as the call keeps them. */
export const peersOf = (snapshot: NativeSnapshot): ReadonlyArray<VoicePeer> =>
	snapshot.peers.map((peer) => ({
		...peer,
		avatarUrl: peer.avatarUrl ?? null,
		cameraTrack: peer.cameraTrack ?? null,
		screenTrack: peer.screenTrack ?? null,
	}))

/** A phone's two cameras, by the position the shell opens (`ShellVoice.setCameraPosition`). */
const PHONE_CAMERAS = [
	{ id: "front", label: "Front camera" },
	{ id: "back", label: "Back camera" },
]

/** The outputs of a snapshot, and the phone's cameras, as the call's settings list them. */
export const devicesOf = (snapshot: NativeSnapshot | null): VoiceDevices => ({
	inputs: [],
	outputs: (snapshot?.outputs ?? []).map(({ id, label }) => ({ id, label })),
	cameras: PHONE_CAMERAS,
	canPickOutput: true,
	// The system asks once, as the call joins; a refusal is the session's word (`micDenied`).
	micAccess: snapshot?.micDenied === true ? "denied" : "unknown",
	hasMic: true,
})

/**
 * What a session's snapshots say, in order: one snapshot's events given the phase before it. A join
 * that never connected fails it; a leave (asked here, or hung up in the system's call screen, which
 * the host also asks the call to do) ends it quietly; anything else that ended it is `Ended`.
 */
export const eventsOf = (
	was: NativeSnapshot["phase"],
	snapshot: NativeSnapshot,
): Result.Result<ReadonlyArray<VoiceEvent>, CallJoinError> => {
	const peers = peersOf(snapshot)
	const extras: ReadonlyArray<VoiceEvent> = [
		...(snapshot.controlFailure ? [{ _tag: "ControlFailed" as const, ...snapshot.controlFailure }] : []),
		...(snapshot.quality == null ? [] : [{ _tag: "ChangedQuality" as const, quality: snapshot.quality }]),
		...(snapshot.failure == null
			? []
			: [
					{
						_tag: "MediaFailed" as const,
						media: snapshot.failure.media,
						reason: snapshot.failure.reason,
					},
				]),
	]
	return Match.value(snapshot.phase).pipe(
		Match.when("connecting", () => Result.succeed([])),
		Match.when("connected", () =>
			Result.succeed<ReadonlyArray<VoiceEvent>>([
				was === "connected" ? { _tag: "ChangedPeers", peers } : { _tag: "Connected", peers },
				...extras,
			]),
		),
		// A camera asked for while reconnecting may fail then: the snapshot that says so is the only one.
		Match.when("reconnecting", () =>
			Result.succeed<ReadonlyArray<VoiceEvent>>([
				was === "reconnecting" ? { _tag: "ChangedPeers", peers } : { _tag: "Reconnecting" },
				...extras,
			]),
		),
		Match.when("disconnected", () =>
			Match.value(snapshot.reason ?? "lost").pipe(
				Match.when("failed", () =>
					Result.fail(
						new CallJoinError({
							reason: "failed",
							message: "The call's server could not be reached.",
						}),
					),
				),
				Match.whenOr("left", "ended", () => Result.succeed([])),
				Match.orElse((reason) =>
					Result.succeed<ReadonlyArray<VoiceEvent>>([{ _tag: "Ended", reason }]),
				),
			),
		),
		Match.exhaustive,
	)
}

/** A channel as the call's names need it. */
export interface CallChannel {
	readonly type: string
	readonly name: string
	readonly organizationName: string | undefined
}

const isNamedChannel = (channel: CallChannel | undefined): channel is CallChannel =>
	(channel?.type === "public" || channel?.type === "private") && channel.name.trim() !== ""

/**
 * The call's name in the app: a channel's own name. A call tapped in Recents hands back the
 * system's name (or `Call`), so a known channel is named from its data, not from what came in.
 */
export const appCallName = (name: string, channel: CallChannel | undefined): string =>
	isNamedChannel(channel) ? channel.name.trim() : name

/**
 * The call's name outside the app: a channel as `#general · Acme`; a DM or a thread keeps its
 * own name (a DM is a person, not a place).
 */
export const systemCallName = (name: string, channel: CallChannel | undefined): string => {
	if (!isNamedChannel(channel)) return name
	const title = `#${channel.name.trim()}`
	const org = channel.organizationName?.trim() ?? ""
	return org === "" ? title : `${title} · ${org}`
}

/**
 * What the app and the system ask of the call, for whichever call is running to take: the app's
 * `JoinVoice` and `ShowVoiceCall` (`phone-host.ts`), and the host's own (Recents, an answered ring,
 * the system's call screen). A join asked for before a signed-in shell is up waits here for it.
 */
export const callRequests: Queue.Queue<CallRequest> = Effect.runSync(Queue.unbounded<CallRequest>())

const decodeChannelId = Schema.decodeUnknownOption(ChannelIdSchema)

/** The host asks to join `channelId`'s call (`__hazel.joinCall`: Recents, an answered ring). */
export const hostJoin = (channelId: string, name: string): void => {
	const id = decodeChannelId(channelId)
	if (Option.isNone(id)) return console.warn("[voice] join for no channel", channelId)
	Queue.offerUnsafe(callRequests, { _tag: "JoinVoice", channelId: id.value, name })
}

/**
 * The host hangs up `channelId`'s call (`__hazel.leaveCall`: the system's call screen ended it, or a
 * ring answered there was hung up before it was joined): the call leaves, joined or not.
 */
export const hostLeave = (channelId: string): void => {
	const id = decodeChannelId(channelId)
	if (Option.isNone(id)) return
	Queue.offerUnsafe(callRequests, { _tag: "LeaveVoice", channelId: id.value })
}

export interface PhoneCallDeps {
	/**
	 * The synced channel `channelId` names, with its workspace's name: what names the call in the
	 * system's call screen and Recents (CallKit), where it stands without the app around it.
	 */
	readonly channelOf: (channelId: ChannelId) => CallChannel | undefined
}

const native = (): ShellVoice | undefined => appShell().voice

/** How often the in-app ring sounds, as the web's (`apps/web/src/voice/ringtone.ts`). */
export const RING_EVERY_MS = 2_600

/** `key` in the phone's own store (UserDefaults), as the call's kept text. */
const keptIn = (kv: KeyValue["Service"], key: string): KeptText => ({
	read: Effect.sync(() => Option.fromNullishOr(kv.get(key))),
	write: (text) => Effect.sync(() => kv.set(key, text)),
})

/**
 * The phone's call: `CallMedia` on the shell's LiveKit session, `CallHost` on the phone, and the
 * headers' `VoicePresence` from what the call reports. Built once per signed-in shell.
 */
export const phoneCallLayer = (deps: PhoneCallDeps) =>
	Layer.effectContext(
		Effect.gen(function* () {
			const kv = yield* KeyValue
			const controls = yield* PubSub.unbounded<VoiceControl>()
			const presence = yield* SubscriptionRef.make<VoiceCallGlance | null>(null)
			const lastSnapshot = yield* SubscriptionRef.make<NativeSnapshot | null>(null)

			const session = (
				credentials: VoiceCredentials,
				start: VoiceStart,
			): Stream.Stream<VoiceEvent, CallJoinError> =>
				Stream.callback<VoiceEvent, CallJoinError>((queue) =>
					Effect.gen(function* () {
						const voice = native()
						if (voice === undefined) {
							return yield* new CallJoinError({
								reason: "failed",
								message: "Voice calling is not on this device.",
							})
						}
						// Listening before the session connects: what the call sends in answer is heard.
						const asked = yield* PubSub.subscribe(controls)
						let phase: NativeSnapshot["phase"] = "connecting"
						let micDenied = false
						const received = (json: string) => {
							const decoded = decodeSnapshot(json)
							if (Option.isNone(decoded)) return console.warn("[voice] snapshot not read", json)
							const snapshot = decoded.value
							// The system's mute button: the call decides, as for its own (`VoiceCall`).
							if (snapshot.ask != null) {
								Queue.offerUnsafe(callRequests, {
									_tag: "SetVoiceMuted",
									muted: snapshot.ask === "mute",
								})
								return
							}
							micDenied = snapshot.micDenied
							Effect.runSync(SubscriptionRef.set(lastSnapshot, snapshot))
							const was = phase
							phase = snapshot.phase
							Result.match(eventsOf(was, snapshot), {
								onFailure: (error) => void Queue.failCauseUnsafe(queue, Cause.fail(error)),
								onSuccess: (events) => {
									for (const event of events) Queue.offerUnsafe(queue, event)
									if (snapshot.phase === "disconnected") Queue.endUnsafe(queue)
								},
							})
						}
						yield* Effect.acquireRelease(
							Effect.sync(() =>
								voice.connect(
									credentials.url,
									credentials.token,
									start.channelId,
									systemCallName(start.name, deps.channelOf(start.channelId)),
									start.muted,
									start.deafened,
									received,
								),
							),
							// Interrupted (a leave, another call, signing out): the room goes, and CallKit's call.
							() => Effect.sync(() => voice.disconnect()),
						)
						// Krisp and Hazel's own filter run in a browser only: the system's voice processing
						// (echo cancellation, noise suppression) is what a phone has.
						const unsupported = (mode: VoiceStart["noise"]): ReadonlyArray<VoiceEvent> => {
							const wanted = noiseWanted(mode, false)
							return wanted === "hazel"
								? [{ _tag: "NoiseUnavailable", filter: "hazel", reason: "unsupported" }]
								: []
						}
						for (const event of unsupported(start.noise)) Queue.offerUnsafe(queue, event)
						const apply = (control: VoiceControl) =>
							Effect.sync(() =>
								Match.valueTags(control, {
									SetMuted: ({ muted }) => {
										voice.setMuted(muted)
										// The system would not give the mic: it stays off, and the user is told.
										if (!muted && micDenied) {
											Queue.offerUnsafe(queue, {
												_tag: "ControlFailed",
												control: "unmute",
												isMuted: true,
												isDeafened: false,
											})
										}
									},
									SetDeafened: ({ deafened }) => voice.setDeafened(deafened),
									SetPeerVolume: ({ peerId, volume }) =>
										voice.setPeerVolume(peerId, volume),
									// The output picked. "System default" (null, which every join replays) is the route a
									// call starts on.
									SetOutputDevice: ({ deviceId }) => voice.setOutput(deviceId ?? "system"),
									SetNoise: ({ mode }) => {
										for (const event of unsupported(mode)) Queue.offerUnsafe(queue, event)
									},
									// No key to hold, no meter's gate, no stats and one mic: nothing to steer.
									SetSampling: () => undefined,
									SetInputDevice: () => undefined,
									// Null is the system's: the front camera, as FaceTime opens.
									SetCameraDevice: ({ deviceId }) =>
										voice.setCameraPosition(deviceId ?? "front"),
									SetCamera: ({ enabled }) => voice.setCamera(enabled),
									SetInput: () => undefined,
									SetTalking: () => undefined,
									// Starting shows the system's broadcast picker; the share shows once it runs.
									SetScreenShare: ({ enabled }) => voice.setScreenShare(enabled),
								}),
							)
						yield* Stream.fromSubscription(asked).pipe(
							Stream.runForEach(apply),
							Effect.forkScoped,
						)
					}),
				)

			const media = CallMedia.of({
				session,
				control: (control) => Effect.asVoid(PubSub.publish(controls, control)),
				devices: Stream.map(SubscriptionRef.changes(lastSnapshot), devicesOf),
				// The system's voice processing has no meter the call reads.
				inputLevels: () => Stream.empty,
				// A screen is shared through the Broadcast extension, when the build carries it.
				capabilities: Effect.sync(() => ({
					krisp: false,
					pushToTalk: false,
					inputLevel: false,
					sensitivity: false,
					screenShare: native()?.canShareScreen ?? false,
				})),
			})

			const host = CallHost.of({
				// A join from Recents is named from its channel once it has synced.
				requests: Stream.fromQueue(callRequests).pipe(
					Stream.map((request): CallRequest =>
						request._tag === "JoinVoice"
							? {
									...request,
									name: appCallName(request.name, deps.channelOf(request.channelId)),
								}
							: request,
					),
				),
				// A phone has no key to hold, no Escape and no links outside a sheet.
				talkSignals: () => Stream.empty,
				recordedKeys: Stream.empty,
				windowFocus: Stream.make(true),
				stageDismissals: Stream.empty,
				settings: keptIn(kv, "hazel.voice.settings"),
				announced: keptIn(kv, "hazel.voice.presence"),
				playCue: (cue, volume) => Effect.sync(() => native()?.cue(cue, volume)),
				reportPresence: (call) =>
					Effect.andThen(
						SubscriptionRef.set(presence, call),
						// The call is over in the app (left, failed, replaced by none): the system's call
						// ends with it, an answered ring that never got a session included.
						Effect.sync(() => {
							if (call === null) native()?.disconnect()
						}),
					),
				// The system rings (CallKit); where it cannot (the simulator, China mainland), the card
				// rings with the app's own chime for as long as it shows.
				ringtone: (volume) =>
					native()?.systemRings === false && volume > 0
						? Stream.fromEffectDrain(
								Effect.repeat(
									Effect.sync(() => native()?.cue("ring", volume)),
									Schedule.spaced(Duration.millis(RING_EVERY_MS)),
								),
							)
						: Stream.empty,
				// Recheck only during the live ring. A background transition, replacement
				// or cancel revokes the silent foreground action. The system owns audio.
				systemFallback: (channelId, startedAt) =>
					Stream.tick(Duration.millis(500)).pipe(
						Stream.mapEffect(() =>
							Effect.callback<boolean>((resume) => {
								const check = native()?.canOfferAnswer
								if (!check) return resume(Effect.succeed(false))
								check(channelId, startedAt, (allowed) =>
									resume(Effect.succeed(allowed === true)),
								)
							}),
						),
						Stream.changes,
					),
				ringWindow: () => Stream.empty,
			})

			return Context.make(CallMedia, media)
				.pipe(Context.add(CallHost, host))
				.pipe(
					Context.add(VoicePresence, VoicePresence.of({ call: SubscriptionRef.changes(presence) })),
				)
		}),
	)
