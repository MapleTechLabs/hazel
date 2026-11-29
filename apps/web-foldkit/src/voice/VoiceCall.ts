// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The web's voice call. It draws nothing: the root (`root/app.ts`) wraps the shell in it, so the call
 * outlives every route, and what shows the call reads it from wherever it sits: the sidebar's panel
 * and a phone's bar (`VoicePanel.ts`), the call view (`VoiceStage.ts`). They send it what was pressed.
 *
 * A channel header's Voice menu sends `JoinVoice` (`shared-screens/src/app/requests.ts`); this reads
 * it off the bus, asks `voice.join` for the provider's credentials and runs `engine.session` while
 * the call lasts. Joining again (another channel, or the other provider) replaces the call and keeps
 * the mic, deafen and volume choices. What the running session is asked goes out on the bus
 * (`VoiceControl`): its adapter lives inside the session's stream, where no Command can reach it.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import {
	type VoiceCredentials,
	VoiceCredentials as VoiceCredentialsSchema,
	VoiceProvider,
} from "@hazel/domain/rpc"
import { ShowToast } from "@hazel/shared-screens/app/requests"
import { VoiceCallGlance } from "@hazel/shared-screens/app/voice"
import { ChannelId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Schema, Stream } from "effect"
import { eventsOf, publish } from "../root/bus"
import { AppRoute, hrefOf } from "../route"
import { playCue, VoiceCue } from "./cues"
import { setVoicePresence } from "./presence"
import { VoiceEngine } from "./engine"
import { announce, presenceTargetOf, VoiceAnnouncer } from "./announce"
import {
	MAX_PEER_VOLUME,
	VoiceControl,
	VoiceEvent,
	VoicePeer,
	VoiceQuality,
	type VoiceStart,
	VoiceStats,
} from "./protocol"

export const PROVIDER_LABEL = { livekit: "LiveKit", realtimekit: "RealtimeKit" } as const satisfies Record<
	VoiceProvider,
	string
>

/** The provider a call is not on: where "Switch provider" takes it. */
export const otherProvider = (provider: VoiceProvider): VoiceProvider =>
	Match.value(provider).pipe(
		Match.when("livekit", () => "realtimekit" as const),
		Match.when("realtimekit", () => "livekit" as const),
		Match.exhaustive,
	)

/** Why a join failed, for its toast. */
const JoinFailure = Schema.Literals(["NotConfigured", "Unauthorized", "Provider", "Media"])
type JoinFailure = typeof JoinFailure.Type

/** How one peer plays here: `volume` 0 to `MAX_PEER_VOLUME`, and silenced without losing it. */
export const PeerSetting = Schema.Struct({ volume: Schema.Finite, isMuted: Schema.Boolean })
export type PeerSetting = typeof PeerSetting.Type

const DEFAULT_PEER_SETTING: PeerSetting = { volume: 1, isMuted: false }

export const VoiceCallMessage = UiSchema.TaggedEnum({
	RequestedJoin: { channelId: ChannelId, provider: VoiceProvider, name: Schema.String },
	SucceededCredentials: { session: Schema.Finite, credentials: VoiceCredentialsSchema },
	FailedJoin: { session: Schema.Finite, reason: JoinFailure, detail: Schema.String },
	ReceivedEvent: { session: Schema.Finite, event: VoiceEvent },
	PressedMute: {},
	PressedDeafen: {},
	PressedLeave: {},
	PressedSwitchProvider: {},
	OpenedStage: {},
	ClosedStage: {},
	ChangedPeerVolume: { peerId: Schema.String, volume: Schema.Finite },
	ToggledPeerMute: { peerId: Schema.String },
	PickedInput: { deviceId: Schema.NullOr(Schema.String) },
	PickedOutput: { deviceId: Schema.NullOr(Schema.String) },
	/** Whether anything showing the call wants its connection read (`shares.collects`). */
	/** The calls (by session) whose numbers a reader shows; a stale one is ignored. */
	ChangedDemand: { statsFor: Schema.Array(Schema.Finite) },
})
export type VoiceCallMessage = typeof VoiceCallMessage.Type

const Call = Schema.Struct({
	/** Bumped by every join, so answers and events of a replaced call are dropped. */
	session: Schema.Finite,
	channelId: ChannelId,
	/** The channel's title when the call was joined, and its page. */
	name: Schema.String,
	href: Schema.String,
	provider: VoiceProvider,
	phase: Schema.Literals(["Joining", "Connected", "Reconnecting"]),
	/** Null until `voice.join` answers; then the session runs. */
	credentials: Schema.NullOr(VoiceCredentialsSchema),
	quality: VoiceQuality,
	peers: Schema.Array(VoicePeer),
	/** The last reading while someone watches the connection; null otherwise. */
	stats: Schema.NullOr(VoiceStats),
	/** The browser holds the call's sound back until the next press or key. */
	isAudioBlocked: Schema.Boolean,
})
export type Call = typeof Call.Type

export const VoiceCallModel = Schema.Struct({
	call: Schema.NullOr(Call),
	sessions: Schema.Finite,
	/** The user's mic switch. The mic is also off while deafened, whatever this says. */
	isMuted: Schema.Boolean,
	isDeafened: Schema.Boolean,
	isStageOpen: Schema.Boolean,
	/** By user id, which both providers use as the peer's id, so a choice survives a provider switch. */
	peerSettings: Schema.Record(Schema.String, PeerSetting),
	/** Null is the system's default device. */
	inputId: Schema.NullOr(Schema.String),
	outputId: Schema.NullOr(Schema.String),
	/** The calls (by session) whose connection numbers a reader has on screen. */
	statsFor: Schema.Array(Schema.Finite),
})
export type VoiceCallModel = typeof VoiceCallModel.Type

/** What the call's readers see. */
export const VoiceCallShared = Schema.Struct({
	call: Schema.NullOr(Call),
	isMuted: Schema.Boolean,
	isDeafened: Schema.Boolean,
	isStageOpen: Schema.Boolean,
	peerSettings: Schema.Record(Schema.String, PeerSetting),
	inputId: Schema.NullOr(Schema.String),
	outputId: Schema.NullOr(Schema.String),
})
export type VoiceCallShared = typeof VoiceCallShared.Type

/** What a reader tells the call: which call's connection numbers it shows, if any. */
export const VoiceCallReport = Schema.Struct({ statsFor: Schema.NullOr(Schema.Finite) })

export const settingOf = (settings: Readonly<Record<string, PeerSetting>>, peerId: string): PeerSetting =>
	settings[peerId] ?? DEFAULT_PEER_SETTING

/** What a peer's setting plays at: nothing while silenced. */
const playedVolume = (setting: PeerSetting) => (setting.isMuted ? 0 : setting.volume)

/** The mic is closed when the user muted it, and always while deafened. */
const isMicOff = (model: Pick<VoiceCallModel, "isMuted" | "isDeafened">) => model.isMuted || model.isDeafened

/** The connection is read while its numbers are on screen: a popover, or the call view. */
/** A popover left open on an earlier call does not count: only one on this call does. */
const isSampling = (model: VoiceCallModel) =>
	model.isStageOpen || (model.call !== null && model.statsFor.includes(model.call.session))

/** `voice.join`, settled into the call's next Message. */
export class FetchVoiceCredentials extends Command.Service<FetchVoiceCredentials>()(
	"hazel/voice/FetchVoiceCredentials",
	{
		args: { session: Schema.Finite, channelId: ChannelId, provider: VoiceProvider },
		success: VoiceCallMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(Effect.service(HazelRpc), (rpc) => ({ session, channelId, provider }) => {
			const failed = (reason: JoinFailure, detail: string) =>
				Effect.succeed(VoiceCallMessage.FailedJoin({ session, reason, detail }))
			return rpc("voice.join", { channelId, provider }).pipe(
				Effect.map((credentials: VoiceCredentials) =>
					VoiceCallMessage.SucceededCredentials({ session, credentials }),
				),
				Effect.catchTags({
					VoiceProviderNotConfiguredError: () => failed("NotConfigured", ""),
					VoiceProviderError: (error) => failed("Provider", error.message),
					UnauthorizedError: () => failed("Unauthorized", ""),
				}),
				// BOUNDARY: transport and server failures read as the provider's here.
				Effect.tapError((error) => Effect.logWarning("voice.join failed", error)),
				Effect.catch((error) => failed("Provider", String(error))),
			)
		}),
	)
}

/** What the running session is asked, in order (`engine.ts` hears it on the bus). */
export class SendVoiceControls extends Command.Service<SendVoiceControls>()("hazel/voice/SendVoiceControls", {
	args: { controls: Schema.Array(VoiceControl) },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ controls }) =>
			Effect.sync(() => {
				for (const control of controls) publish({ _tag: "VoiceControl", control })
				return Component.noop
			}),
		),
	)
}

/** The call at a glance, to whatever shows it outside the call (`presence.ts`). */
export class ReportVoicePresence extends Command.Service<ReportVoicePresence>()(
	"hazel/voice/ReportVoicePresence",
	{ args: { call: Schema.NullOr(VoiceCallGlance) }, success: Component.Noop },
) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ call }) =>
			Effect.sync(() => {
				setVoicePresence(call)
				return Component.noop
			}),
		),
	)
}

/** A call's sound (`cues.ts`), at the app's sound volume. */
export class PlayVoiceCue extends Command.Service<PlayVoiceCue>()("hazel/voice/PlayVoiceCue", {
	args: { cue: VoiceCue, volume: Schema.Finite },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ cue, volume }) =>
			Effect.sync(() => {
				playCue(cue, volume)
				return Component.noop
			}),
		),
	)
}

/**
 * What a join that failed in the browser says (`VoiceJoinError`'s message is the browser's or the
 * SDK's own): a refused or missing mic gets its own words and what to do; anything else is shown as
 * it came, under the provider's name.
 */
const mediaToast = (name: string, detail: string) =>
	/not ?allowed|permission|denied/i.test(detail)
		? {
				title: "Microphone access is blocked",
				description: "Allow the microphone for this site in your browser, then join again.",
			}
		: /not ?found|no (audio|input|microphone)/i.test(detail)
			? {
					title: "No microphone found",
					description: "Connect one, then join again.",
				}
			: {
					title: `Couldn't join on ${name}`,
					description: detail || "Check your connection, then try again.",
				}

export const failureToast = (provider: VoiceProvider, reason: JoinFailure, detail: string) => {
	const name = PROVIDER_LABEL[provider]
	return Match.value(reason).pipe(
		Match.when("NotConfigured", () => ({
			title: `${name} isn't set up here`,
			description: `This workspace has no ${name} keys. Try ${PROVIDER_LABEL[otherProvider(provider)]}.`,
		})),
		Match.when("Unauthorized", () => ({
			title: "Couldn't join the call",
			description: "You don't have access to this channel.",
		})),
		Match.when("Media", () => mediaToast(name, detail)),
		Match.when("Provider", () => ({
			title: `Couldn't join on ${name}`,
			description: detail || "Try again in a moment.",
		})),
		Match.exhaustive,
	)
}

/** Why the mic switch failed, for its toast. */
const controlToast = (control: "mute" | "unmute") =>
	Match.value(control).pipe(
		Match.when("mute", () => ({
			title: "Couldn't mute",
			description: "Your microphone is still on. Try again, or leave the call.",
		})),
		Match.when("unmute", () => ({
			title: "Couldn't unmute",
			description: "Check that this site may use your microphone.",
		})),
		Match.exhaustive,
	)

/** The call as a page outside it shows it; null without one. */
export const glanceOf = (model: Pick<VoiceCallModel, "call">): VoiceCallGlance | null =>
	model.call === null
		? null
		: {
				channelId: model.call.channelId,
				name: model.call.name,
				provider: model.call.provider,
				phase: model.call.phase,
				people: model.call.peers.length,
			}

const sameGlance = (a: VoiceCallGlance | null, b: VoiceCallGlance | null) =>
	a === b ||
	(a !== null &&
		b !== null &&
		a.channelId === b.channelId &&
		a.name === b.name &&
		a.provider === b.provider &&
		a.phase === b.phase &&
		a.people === b.people)

/**
 * The session a switch of provider or a rejoin starts next. Every join takes the next number and
 * the call in progress holds the last one given, so what was open on this call can follow it there.
 */
export const nextSessionOf = (call: Pick<Call, "session">): number => call.session + 1

/** How loud each peer plays, by peer: what a session starts from, before anyone is heard. */
const peerVolumesOf = (model: VoiceCallModel): Readonly<Record<string, number>> =>
	Object.fromEntries(
		Object.entries(model.peerSettings).map(([peerId, setting]) => [peerId, playedVolume(setting)]),
	)

/**
 * The mic and the deafen, in the order the session takes them. Deafening, the mic goes first: the
 * deafen waits for a mic that is off (`protocol.ts`). Undeafening, the deafen goes first, so a mic
 * that then fails to open is reported by a session that is no longer deafened.
 */
const micControls = (model: VoiceCallModel): ReadonlyArray<VoiceControl> => {
	const mic = VoiceControl.cases.SetMuted.make({ muted: isMicOff(model) })
	const deafen = VoiceControl.cases.SetDeafened.make({ deafened: model.isDeafened })
	return model.isDeafened ? [mic, deafen] : [deafen, mic]
}

/** Everything a session that connected (or is back after a reconnect) is told again. */
const syncControls = (model: VoiceCallModel): ReadonlyArray<VoiceControl> => [
	...micControls(model),
	// Devices picked while joining or reconnecting reach the session once it runs.
	VoiceControl.cases.SetInputDevice.make({ deviceId: model.inputId }),
	VoiceControl.cases.SetOutputDevice.make({ deviceId: model.outputId }),
	...Object.entries(peerVolumesOf(model)).map(([peerId, volume]) =>
		VoiceControl.cases.SetPeerVolume.make({ peerId, volume }),
	),
	VoiceControl.cases.SetSampling.make({ enabled: isSampling(model) }),
]

/** Who came and who went between two readings of the call, other than the user. */
const arrivalCue = (before: ReadonlyArray<VoicePeer>, after: ReadonlyArray<VoicePeer>): VoiceCue | null => {
	const others = (peers: ReadonlyArray<VoicePeer>) =>
		new Set(peers.filter((peer) => !peer.isSelf).map((peer) => peer.id))
	const was = others(before)
	const now = others(after)
	if (Array.from(now).some((id) => !was.has(id))) return "peerJoined"
	if (Array.from(was).some((id) => !now.has(id))) return "peerLeft"
	return null
}

export const VoiceCallProps = Schema.Struct({
	/** The organization on screen: a joined channel's page is under it. */
	orgSlug: Schema.String,
	/** The app's sound settings: off plays no cue, the volume scales them. */
	soundEnabled: Schema.Boolean,
	soundVolume: Schema.Finite,
})
export type VoiceCallProps = typeof VoiceCallProps.Type

/** The Commands the call issues: each settles into one of its Messages, or into nothing. */
export type VoiceCallCommand = Command.Command<
	VoiceCallMessage | Component.Noop,
	FetchVoiceCredentials | SendVoiceControls | PlayVoiceCue | ShowToast
>

/** A Message's result: the next Model and the Commands to run. */
export interface Next {
	readonly model: VoiceCallModel
	readonly commands: ReadonlyArray<VoiceCallCommand>
}

export const initialModel: VoiceCallModel = {
	call: null,
	sessions: 0,
	isMuted: false,
	isDeafened: false,
	isStageOpen: false,
	peerSettings: {},
	inputId: null,
	outputId: null,
	statsFor: [],
}

const none: ReadonlyArray<VoiceCallCommand> = []

/**
 * The call's decisions: what a Message makes of the Model, and what the running session is told.
 * Plain data in and out, so they are tested without a component (`VoiceCall.test.ts`).
 */
export const update = (model: VoiceCallModel, message: VoiceCallMessage, props: VoiceCallProps): Next => {
	const call = model.call
	const unchanged: Next = { model, commands: none }
	const cue = (name: VoiceCue): ReadonlyArray<VoiceCallCommand> =>
		props.soundEnabled ? [PlayVoiceCue.make({ cue: name, volume: props.soundVolume })] : none
	/** To the session, which hears nothing until it has connected (it is told everything then). */
	const send = (...controls: ReadonlyArray<VoiceControl>): ReadonlyArray<VoiceCallCommand> =>
		call?.phase === "Connected" && controls.length > 0 ? [SendVoiceControls.make({ controls })] : none
	/** `next`, telling the session when what it should sample changed. */
	const sampled = (next: VoiceCallModel): Next => {
		const enabled = isSampling(next)
		if (enabled === isSampling(model)) return { model: next, commands: none }
		// A reading nobody watches goes stale: the next watcher starts from none.
		const cleared =
			enabled || next.call === null ? next : { ...next, call: { ...next.call, stats: null } }
		return { model: cleared, commands: send(VoiceControl.cases.SetSampling.make({ enabled })) }
	}
	const join = (target: { channelId: ChannelId; provider: VoiceProvider; name: string }): Next => {
		const next = model.sessions + 1
		// The same channel on the other provider keeps its page: the organization on screen may be
		// another one by now. Only another channel is linked from where it was joined.
		const href =
			call !== null && call.channelId === target.channelId
				? call.href
				: hrefOf(AppRoute.ChatChannel({ orgSlug: props.orgSlug, channelId: target.channelId }))
		return {
			model: {
				...model,
				sessions: next,
				call: {
					session: next,
					channelId: target.channelId,
					name: target.name,
					href,
					provider: target.provider,
					phase: "Joining",
					credentials: null,
					quality: "unknown",
					peers: [],
					stats: null,
					isAudioBlocked: false,
				},
			},
			commands: [
				FetchVoiceCredentials.make({
					session: next,
					channelId: target.channelId,
					provider: target.provider,
				}),
			],
		}
	}
	const left = (...commands: ReadonlyArray<VoiceCallCommand>): Next => ({
		model: { ...model, call: null, isStageOpen: false },
		commands,
	})
	const withPeerSetting = (peerId: string, setting: PeerSetting): Next => ({
		model: { ...model, peerSettings: { ...model.peerSettings, [peerId]: setting } },
		commands: send(VoiceControl.cases.SetPeerVolume.make({ peerId, volume: playedVolume(setting) })),
	})

	return VoiceCallMessage.match(message, {
		RequestedJoin: (target) =>
			// Asked for the call it is already in: show it.
			call !== null && call.channelId === target.channelId && call.provider === target.provider
				? sampled({ ...model, isStageOpen: true })
				: join(target),
		PressedSwitchProvider: () =>
			call === null
				? unchanged
				: join({
						channelId: call.channelId,
						provider: otherProvider(call.provider),
						name: call.name,
					}),
		SucceededCredentials: ({ session: id, credentials }) =>
			call?.session !== id
				? unchanged
				: { model: { ...model, call: { ...call, credentials } }, commands: none },
		FailedJoin: ({ session: id, reason, detail }) =>
			call?.session !== id
				? unchanged
				: left(
						ShowToast.make({
							toast: { intent: "error", ...failureToast(call.provider, reason, detail) },
						}),
					),
		ReceivedEvent: ({ session: id, event }) => {
			if (call === null || call.session !== id) return unchanged
			return Match.valueTags(event, {
				Connected: ({ peers }): Next => ({
					model: { ...model, call: { ...call, phase: "Connected", peers } },
					commands: [
						SendVoiceControls.make({ controls: syncControls(model) }),
						// Back after a reconnect is no arrival.
						...(call.phase === "Joining" ? cue("joined") : none),
					],
				}),
				ChangedPeers: ({ peers }): Next => {
					const self = peers.find((peer) => peer.isSelf)
					const arrival = arrivalCue(call.peers, peers)
					return {
						model: {
							...model,
							// The provider's word on the mic (a mic it could not open stays off); while
							// deafened the mic is off whatever the switch says, so the switch keeps its own.
							isMuted: model.isDeafened || self === undefined ? model.isMuted : self.isMuted,
							call: { ...call, peers },
						},
						commands: arrival === null ? none : cue(arrival),
					}
				},
				Reconnecting: (): Next => ({
					model: { ...model, call: { ...call, phase: "Reconnecting" } },
					commands: none,
				}),
				// Not the user's doing (leaving is `PressedLeave`): the provider closed it, or the network did.
				Ended: () =>
					left(
						ShowToast.make({
							toast: {
								intent: "info",
								title: "The call ended",
								description: `${PROVIDER_LABEL[call.provider]} closed the connection. Join again from the channel.`,
							},
						}),
						...cue("left"),
					),
				ChangedQuality: ({ quality }): Next => ({
					model: { ...model, call: { ...call, quality } },
					commands: none,
				}),
				SampledStats: ({ stats }): Next =>
					isSampling(model)
						? { model: { ...model, call: { ...call, stats } }, commands: none }
						: unchanged,
				// The switches go back to what the SDK has: a mic that did not close is shown open,
				// and the deafen that went with it is off. As with `ChangedPeers`, the user's own
				// mic switch is kept while the SDK is deafened.
				ControlFailed: ({ control, isMuted, isDeafened }): Next => ({
					model: { ...model, isMuted: isDeafened ? model.isMuted : isMuted, isDeafened },
					commands: [ShowToast.make({ toast: { intent: "error", ...controlToast(control) } })],
				}),
				ChangedPlayback: ({ isBlocked }): Next => ({
					model: { ...model, call: { ...call, isAudioBlocked: isBlocked } },
					commands: none,
				}),
			})
		},
		PressedMute: () => {
			if (call?.phase !== "Connected") return unchanged
			// Unmuting while deafened means "I want to talk": it ends the deafen too.
			const next = model.isDeafened
				? { ...model, isMuted: false, isDeafened: false }
				: { ...model, isMuted: !model.isMuted }
			return {
				model: next,
				// Just the mic, unless a deafen ends with it.
				commands: send(
					...(model.isDeafened
						? micControls(next)
						: [VoiceControl.cases.SetMuted.make({ muted: isMicOff(next) })]),
				),
			}
		},
		PressedDeafen: () => {
			if (call?.phase !== "Connected") return unchanged
			const next = { ...model, isDeafened: !model.isDeafened }
			return {
				model: next,
				commands: send(...micControls(next)),
			}
		},
		PressedLeave: () => (call === null ? unchanged : left(...cue("left"))),
		OpenedStage: () => (call === null ? unchanged : sampled({ ...model, isStageOpen: true })),
		ClosedStage: () => sampled({ ...model, isStageOpen: false }),
		ChangedDemand: ({ statsFor }) => sampled({ ...model, statsFor }),
		ChangedPeerVolume: ({ peerId, volume }) =>
			// Moving the slider is asking to hear them: it lifts a mute.
			withPeerSetting(peerId, {
				volume: Math.min(MAX_PEER_VOLUME, Math.max(0, volume)),
				isMuted: false,
			}),
		ToggledPeerMute: ({ peerId }) => {
			const current = settingOf(model.peerSettings, peerId)
			return withPeerSetting(peerId, { ...current, isMuted: !current.isMuted })
		},
		PickedInput: ({ deviceId }) => ({
			model: { ...model, inputId: deviceId },
			commands: send(VoiceControl.cases.SetInputDevice.make({ deviceId })),
		}),
		PickedOutput: ({ deviceId }) => ({
			model: { ...model, outputId: deviceId },
			commands: send(VoiceControl.cases.SetOutputDevice.make({ deviceId })),
		}),
	})
}

export const VoiceCall = Hazel.component({
	name: "VoiceCall",
	props: VoiceCallProps,
	model: VoiceCallModel,
	message: VoiceCallMessage,
	shares: {
		value: ({ model }): VoiceCallShared => ({
			call: model.call,
			isMuted: model.isMuted,
			isDeafened: model.isDeafened,
			isStageOpen: model.isStageOpen,
			peerSettings: model.peerSettings,
			inputId: model.inputId,
			outputId: model.outputId,
		}),
		schema: VoiceCallShared,
		receives: [
			"PressedMute",
			"PressedDeafen",
			"PressedLeave",
			"PressedSwitchProvider",
			"OpenedStage",
			"ClosedStage",
			"ChangedPeerVolume",
			"ToggledPeerMute",
			"PickedInput",
			"PickedOutput",
		],
		collects: {
			schema: VoiceCallReport,
			onChange: (reports) =>
				VoiceCallMessage.ChangedDemand({
					statsFor: reports.flatMap((report) =>
						report.statsFor === null ? [] : [report.statsFor],
					),
				}),
		},
	},
	// A reload cannot bring a call back: its session is gone with the page.
	restore: false,
}).make({
	init: () => initialModel,
	update: ($, message) => {
		const next = update($.model, message, $.props)
		if (next.model === $.model && next.commands.length === 0) return $.model
		// What a page outside the call shows of it (a header's "In call") follows every change.
		const glance = glanceOf(next.model)
		return sameGlance(glance, glanceOf($.model))
			? $.set(next.model).run(...next.commands)
			: $.set(next.model).run(...next.commands, ReportVoicePresence.make({ call: glance }))
	},
	subscriptions: ({ model }) => {
		const call = model.call
		const credentials = call?.credentials ?? null
		// How the session starts, read when it does: a muted or deafened join never opens up first.
		const start: VoiceStart = {
			muted: isMicOff(model),
			deafened: model.isDeafened,
			inputId: model.inputId,
			outputId: model.outputId,
			peerVolumes: peerVolumesOf(model),
		}
		const announced = presenceTargetOf(call)
		return [
			Subscription.make("joinRequests", [], () =>
				eventsOf("AppRequest").pipe(
					Stream.map(({ request }) => request),
					Stream.filter((request) => request._tag === "JoinVoice"),
					Stream.map(({ channelId, provider, name }) =>
						VoiceCallMessage.RequestedJoin({ channelId, provider, name }),
					),
				),
			),
			// Emits nothing: when the call's owner goes (signing out), what it last reported of the
			// call goes with it, so no header is left saying "In call".
			Subscription.make("presence", [], () =>
				Stream.never.pipe(Stream.ensuring(Effect.sync(() => setVoicePresence(null)))),
			),
			// Runs while the call has credentials; a new session (or none) ends the old one.
			Subscription.make(
				"session",
				[call === null || credentials === null ? -1 : call.session],
				([id]) =>
					id === -1 || credentials === null
						? Stream.empty
						: Stream.unwrap(
								Effect.map(Effect.service(VoiceEngine), (engine) =>
									engine.session(credentials, start),
								),
							).pipe(
								Stream.map((event) => VoiceCallMessage.ReceivedEvent({ session: id, event })),
								Stream.catchTag("VoiceJoinError", (error) =>
									Stream.make(
										VoiceCallMessage.FailedJoin({
											session: id,
											reason: "Media",
											detail: error.message,
										}),
									),
								),
							),
			),
			// Everyone's sidebar shows who is in this call (`announce.ts`): the server is told while
			// this call is connected.
			Subscription.make(
				"announce",
				[announced === null ? "" : `${announced.channelId}:${announced.provider}`],
				() =>
					announced === null
						? Stream.empty
						: Stream.unwrap(
								Effect.map(Effect.service(VoiceAnnouncer), (sender) =>
									announce(sender, announced),
								),
							),
			),
		]
	},
	parts: () => ({}),
})

/** The call's Commands, on the app's RPC client, and the engine its surfaces run on. */
export const voiceCallLayer = Layer.mergeAll(
	VoiceEngine.layer,
	VoiceAnnouncer.layer,
	FetchVoiceCredentials.layer,
	SendVoiceControls.layer,
	PlayVoiceCue.layer,
	ReportVoicePresence.layer,
)
