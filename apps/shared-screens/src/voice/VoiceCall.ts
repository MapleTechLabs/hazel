/**
 * The voice call. It draws nothing: the host's root wraps the shell in it, so the call outlives every
 * route, and what shows the call reads it from wherever it sits: the sidebar's panel and a phone's
 * bar (`VoicePanel.ts`), the call's full view (`VoiceStage.ts`). They send it what was pressed.
 *
 * A channel header's phone button sends `JoinVoice` (`app/requests.ts`), which the host passes on
 * (`CallHost.requests`); this asks `voice.join` for LiveKit's credentials and runs
 * `CallMedia.session` while the call lasts. Joining another channel's call replaces this one and
 * keeps the mic, deafen and volume choices; the camera and a screen share start off on every call.
 * The sidebar's row for this call sends `ShowVoiceCall`, which opens the full view. What the running
 * session is asked goes to `CallMedia.control` (`VoiceControl`).
 *
 * It also holds how the mic is cleaned and when it sends (`settings.ts`, kept by the host per
 * device), and listens for the push-to-talk key while a call in that mode is connected
 * (`CallHost.talkSignals`). Its state is `call-state.ts`, its Commands `call-commands.ts`.
 */
import { Command, Component, Subscription } from "@effect/ui"
import { ChannelId } from "@hazel/schema"
import { Tessera } from "@hazel/ui/vocabulary/index"
import { Effect, Match, Schema, Stream } from "effect"
import { ShowToast } from "../app/requests"
import { AppRoute, hrefOf } from "../app/route"
import { type VoiceCallGlance } from "../app/voice"
import { announce, announcedChannelOf, VoiceAnnouncer } from "./announce"
import {
	FetchVoiceCredentials,
	PlayVoiceCue,
	ReportVoicePresence,
	SaveVoiceSettings,
	SendVoiceControls,
} from "./call-commands"
import {
	type Call,
	isMicOff,
	isSampling,
	type PeerSetting,
	playedVolume,
	settingOf,
	VoiceCallMessage,
	VoiceCallModel,
	VoiceCallReport,
	VoiceCallShared,
} from "./call-state"
import {
	controlToast,
	failureToast,
	inputToast,
	joinFailureOf,
	mediaFailedToast,
	noiseToast,
} from "./call-toasts"
import type { VoiceCue } from "./cues"
import { CallHost, fromHost } from "./host"
import { CallMedia } from "./media"
import {
	InputMode,
	isFilter,
	type NoiseMode,
	MAX_PEER_VOLUME,
	noiseWanted,
	VoiceControl,
	type VoiceInput,
	type VoicePeer,
	type VoiceStart,
} from "./protocol"
import { loadVoiceSettings, type VoiceSettings } from "./settings"

/** The user in their own call; undefined until the session has said who is in it. */
export const selfOf = (call: Pick<Call, "peers">): VoicePeer | undefined =>
	call.peers.find((peer) => peer.isSelf)

/** The call as a page outside it shows it; null without one. */
export const glanceOf = (model: Pick<VoiceCallModel, "call">): VoiceCallGlance | null =>
	model.call === null
		? null
		: {
				channelId: model.call.channelId,
				name: model.call.name,
				phase: model.call.phase,
				people: model.call.peers.length,
			}

const sameGlance = (a: VoiceCallGlance | null, b: VoiceCallGlance | null) =>
	a === b ||
	(a !== null &&
		b !== null &&
		a.channelId === b.channelId &&
		a.name === b.name &&
		a.phase === b.phase &&
		a.people === b.people)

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

/** When the open mic sends, as the session takes it. */
const inputOf = (model: Pick<VoiceCallModel, "inputMode" | "sensitivity">): VoiceInput => ({
	mode: model.inputMode,
	sensitivity: model.sensitivity,
})

/** What is kept for the next page. */
const settingsOf = (model: VoiceCallModel): VoiceSettings => ({
	noise: model.noise,
	inputMode: model.inputMode,
	sensitivity: model.sensitivity,
	talkKey: model.talkKey,
})

/**
 * What cleans the mic on this call: the choice as this call's server takes it (`noiseWanted`: Krisp
 * is Hazel's own filter where Krisp cannot run), or the browser's own while the filter asked for is
 * not running.
 */
export const noiseInUse = (
	model: Pick<VoiceCallShared, "noise" | "noiseFallback">,
	canKrisp: boolean,
): NoiseMode => {
	const wanted = noiseWanted(model.noise, canKrisp)
	return isFilter(wanted) && model.noiseFallback !== null ? "standard" : wanted
}

/** Everything a session that connected (or is back after a reconnect) is told again. */
const syncControls = (model: VoiceCallModel): ReadonlyArray<VoiceControl> => [
	// The gate before the mic: a mic that opens now opens behind it.
	VoiceControl.cases.SetInput.make({ input: inputOf(model) }),
	VoiceControl.cases.SetTalking.make({ talking: model.isTalking }),
	...micControls(model),
	VoiceControl.cases.SetNoise.make({ mode: model.noise, retry: false }),
	// Devices picked while joining or reconnecting reach the session once it runs.
	VoiceControl.cases.SetInputDevice.make({ deviceId: model.inputId }),
	VoiceControl.cases.SetOutputDevice.make({ deviceId: model.outputId }),
	VoiceControl.cases.SetCameraDevice.make({ deviceId: model.cameraId }),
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
	/** Where the app is, as the full view's `routeKey`: the page the view opens over. */
	routeKey: Schema.String,
})
export type VoiceCallProps = typeof VoiceCallProps.Type

/** The Commands the call issues: each settles into one of its Messages, or into nothing. */
export type VoiceCallCommand = Command.Command<
	VoiceCallMessage | Component.Noop,
	FetchVoiceCredentials | SendVoiceControls | PlayVoiceCue | SaveVoiceSettings | ShowToast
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
	stageRoute: null,
	peerSettings: {},
	inputId: null,
	outputId: null,
	cameraId: null,
	// The best each place has: Krisp on LiveKit Cloud, Hazel's own filter elsewhere (`noiseWanted`).
	noise: "krisp",
	noiseFallback: null,
	hasToldNoise: false,
	hasToldInput: false,
	inputMode: "voice",
	sensitivity: null,
	talkKey: "ControlRight",
	isTalking: false,
	statsFor: [],
}

/** The sensitivity a mic gets when automatic is turned off: above a quiet room, below a voice. */
export const DEFAULT_SENSITIVITY = 0.4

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
	const opened = (): Next => sampled({ ...model, isStageOpen: true, stageRoute: props.routeKey })
	const join = (target: { channelId: ChannelId; name: string }): Next => {
		const next = model.sessions + 1
		return {
			model: {
				...model,
				sessions: next,
				// A new call tries its noise filter again, and starts with no key down.
				noiseFallback: null,
				isTalking: false,
				call: {
					session: next,
					channelId: target.channelId,
					name: target.name,
					// Linked from where it was joined: the organization on screen may be another later.
					href: hrefOf(
						AppRoute.ChatChannel({ orgSlug: props.orgSlug, channelId: target.channelId }),
					),
					phase: "Joining",
					credentials: null,
					quality: "unknown",
					peers: [],
					stats: null,
					isAudioBlocked: false,
				},
			},
			commands: [FetchVoiceCredentials.make({ session: next, channelId: target.channelId })],
		}
	}
	const left = (...commands: ReadonlyArray<VoiceCallCommand>): Next => ({
		model: { ...model, call: null, isStageOpen: false, noiseFallback: null, isTalking: false },
		commands,
	})
	/** `next`, a setting changed: kept for the next page, and the session is told `controls`. */
	const configured = (next: VoiceCallModel, ...controls: ReadonlyArray<VoiceControl>): Next => ({
		model: next,
		commands: [...send(...controls), SaveVoiceSettings.make({ settings: settingsOf(next) })],
	})
	/** `next` with the key up once its mic is off: a muted mic is not talking. */
	const quieted = (next: VoiceCallModel): VoiceCallModel =>
		next.isTalking && isMicOff(next) ? { ...next, isTalking: false } : next
	const talkControl = (next: VoiceCallModel): ReadonlyArray<VoiceControl> =>
		next.isTalking === model.isTalking
			? []
			: [VoiceControl.cases.SetTalking.make({ talking: next.isTalking })]
	const withPeerSetting = (peer: string, setting: PeerSetting): Next => ({
		model: { ...model, peerSettings: { ...model.peerSettings, [peer]: setting } },
		commands: send(
			VoiceControl.cases.SetPeerVolume.make({ peerId: peer, volume: playedVolume(setting) }),
		),
	})

	return VoiceCallMessage.match(message, {
		LoadedSettings: ({ settings }) => ({
			model: {
				...model,
				noise: settings.noise,
				inputMode: settings.inputMode,
				sensitivity: settings.sensitivity,
				talkKey: settings.talkKey,
			},
			commands: none,
		}),
		RequestedJoin: (target) =>
			// Asked for the call it is already in: show it.
			call !== null && call.channelId === target.channelId ? opened() : join(target),
		SucceededCredentials: ({ session: id, credentials }) =>
			call?.session !== id
				? unchanged
				: { model: { ...model, call: { ...call, credentials } }, commands: none },
		FailedJoin: ({ session: id, reason, detail }) =>
			call?.session !== id
				? unchanged
				: left(ShowToast.make({ toast: { intent: "error", ...failureToast(reason, detail) } })),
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
							// The SDK's word on the mic (a mic it could not open stays off); while
							// deafened the mic is off whatever the switch says, so the switch keeps its own.
							isMuted: model.isDeafened || self === undefined ? model.isMuted : self.isMuted,
							call: { ...call, peers },
						},
						commands: arrival === null ? none : cue(arrival),
					}
				},
				// The talk key is only heard while connected, so a reconnect would lose its release: it is
				// let go here, and the `Connected` after it sends the mic closed, not still held.
				Reconnecting: (): Next => ({
					model: { ...model, isTalking: false, call: { ...call, phase: "Reconnecting" } },
					commands: none,
				}),
				// Not the user's doing (leaving is `PressedLeave`): LiveKit closed it, or the network did.
				Ended: () =>
					left(
						ShowToast.make({
							toast: {
								intent: "info",
								title: "The call ended",
								description: "The connection closed. Join again from the channel.",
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
				// The choice stays (the next call tries again); the settings show what runs. A browser
				// that cannot run the filter is no news: the settings say so. A failure is said once.
				NoiseUnavailable: ({ filter, reason }): Next => {
					const tells = reason === "failed" && !model.hasToldNoise
					return {
						model: { ...model, noiseFallback: reason, hasToldNoise: model.hasToldNoise || tells },
						commands: tells
							? [ShowToast.make({ toast: { intent: "info", ...noiseToast(filter) } })]
							: none,
					}
				},
				// Nothing holds the mic's sound back. Push to talk was muted by the session, so it is
				// shown muted; voice activity sends everything, which is automatic sensitivity.
				InputUnavailable: ({ isMuted }): Next => ({
					model:
						model.inputMode === "pushToTalk"
							? {
									...model,
									hasToldInput: true,
									isMuted: model.isDeafened ? model.isMuted : isMuted,
									isTalking: false,
								}
							: { ...model, sensitivity: null, hasToldInput: true },
					// Followed every time (the settings fall back to automatic), said once.
					commands: model.hasToldInput
						? none
						: [ShowToast.make({ toast: { intent: "error", ...inputToast(model.inputMode) } })],
				}),
				// Nothing to put back: the camera and the share are shown from what the people carry.
				MediaFailed: ({ media, reason }): Next => ({
					model,
					commands: [
						ShowToast.make({ toast: { intent: "error", ...mediaFailedToast(media, reason) } }),
					],
				}),
			})
		},
		PressedMute: () => {
			if (call?.phase !== "Connected") return unchanged
			// Unmuting while deafened means "I want to talk": it ends the deafen too.
			const next = quieted(
				model.isDeafened
					? { ...model, isMuted: false, isDeafened: false }
					: { ...model, isMuted: !model.isMuted },
			)
			return {
				model: next,
				// Just the mic, unless a deafen ends with it.
				commands: send(
					...talkControl(next),
					...(model.isDeafened
						? micControls(next)
						: [VoiceControl.cases.SetMuted.make({ muted: isMicOff(next) })]),
				),
			}
		},
		PressedDeafen: () => {
			if (call?.phase !== "Connected") return unchanged
			const next = quieted({ ...model, isDeafened: !model.isDeafened })
			return {
				model: next,
				commands: send(...talkControl(next), ...micControls(next)),
			}
		},
		PressedLeave: () => (call === null ? unchanged : left(...cue("left"))),
		// Hung up where the host shows the call (or a join under way dropped there): a leave. A join
		// that never connected was never heard joining, so it is not heard leaving either.
		RequestedLeave: ({ channelId }) =>
			call?.channelId !== channelId
				? unchanged
				: left(...(call.phase === "Joining" ? none : cue("left"))),
		// The host's mute button, in any phase: a session that connects later is told the mic then.
		// Unmuting while deafened ends the deafen too, as the mic button does.
		// A mute pressed while deafened is kept, so undeafening later leaves the mic shut, as the
		// host's screen shows it; the deafen already holds the mic off, so the session hears nothing.
		RequestedMute: ({ muted }) => {
			if (call === null || (model.isMuted === muted && isMicOff(model) === muted)) return unchanged
			const next = quieted(
				muted ? { ...model, isMuted: true } : { ...model, isMuted: false, isDeafened: false },
			)
			return {
				model: next,
				// Just the mic, unless a deafen ends with it (as `PressedMute`).
				commands: send(
					...talkControl(next),
					...(!model.isDeafened
						? [VoiceControl.cases.SetMuted.make({ muted: isMicOff(next) })]
						: next.isDeafened
							? []
							: micControls(next)),
				),
			}
		},
		// The session's own word decides which way a press goes, so a camera that never started
		// (refused) is asked for again, not "turned off".
		PressedCamera: () =>
			call?.phase !== "Connected"
				? unchanged
				: {
						model,
						commands: send(
							VoiceControl.cases.SetCamera.make({ enabled: selfOf(call)?.cameraTrack == null }),
						),
					},
		PressedScreenShare: () =>
			call?.phase !== "Connected"
				? unchanged
				: {
						model,
						commands: send(
							VoiceControl.cases.SetScreenShare.make({
								enabled: selfOf(call)?.screenTrack == null,
							}),
						),
					},
		RequestedStage: ({ channelId }) =>
			call === null || call.channelId !== channelId ? unchanged : opened(),
		OpenedStage: () => (call === null ? unchanged : opened()),
		// Asked of a view that is not open (Escape with the call minimised): nothing changes.
		ClosedStage: () => (model.isStageOpen ? sampled({ ...model, isStageOpen: false }) : unchanged),
		// Told a moment after the page changed: a view opened on the new page since then stays.
		LeftPage: () =>
			model.isStageOpen && model.stageRoute !== props.routeKey
				? sampled({ ...model, isStageOpen: false })
				: unchanged,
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
		PickedCamera: ({ deviceId }) => ({
			model: { ...model, cameraId: deviceId },
			commands: send(VoiceControl.cases.SetCameraDevice.make({ deviceId })),
		}),
		PickedOutput: ({ deviceId }) => ({
			model: { ...model, outputId: deviceId },
			commands: send(VoiceControl.cases.SetOutputDevice.make({ deviceId })),
		}),
		// Picking a filter again after it failed asks the session to try again.
		PickedNoise: ({ mode }) =>
			configured(
				{ ...model, noise: mode, noiseFallback: null },
				VoiceControl.cases.SetNoise.make({ mode, retry: true }),
			),
		PickedInputMode: ({ mode }) => {
			if (mode === model.inputMode) return unchanged
			// Another mode starts with no key down.
			const next = { ...model, inputMode: mode, isTalking: false }
			return configured(
				next,
				VoiceControl.cases.SetInput.make({ input: inputOf(next) }),
				VoiceControl.cases.SetTalking.make({ talking: false }),
			)
		},
		ChangedSensitivity: ({ sensitivity }) => {
			const next = {
				...model,
				sensitivity: sensitivity === null ? null : Math.min(1, Math.max(0, sensitivity)),
			}
			return configured(next, VoiceControl.cases.SetInput.make({ input: inputOf(next) }))
		},
		// The old key may be down: with another key bound, its release would never be heard.
		PickedTalkKey: ({ code }) => {
			const next = { ...model, talkKey: code, isTalking: false }
			return configured(next, ...talkControl(next))
		},
		// The key opens a mic that is on, in a call that is connected: muted is muted.
		PressedTalk: () => {
			if (call?.phase !== "Connected" || model.inputMode !== "pushToTalk") return unchanged
			if (model.isTalking || isMicOff(model)) return unchanged
			return {
				model: { ...model, isTalking: true },
				commands: send(VoiceControl.cases.SetTalking.make({ talking: true })),
			}
		},
		ReleasedTalk: () =>
			model.isTalking
				? {
						model: { ...model, isTalking: false },
						commands: send(VoiceControl.cases.SetTalking.make({ talking: false })),
					}
				: unchanged,
	})
}

export const VoiceCall = Tessera.component({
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
			cameraId: model.cameraId,
			noise: model.noise,
			noiseFallback: model.noiseFallback,
			inputMode: model.inputMode,
			sensitivity: model.sensitivity,
			talkKey: model.talkKey,
			isTalking: model.isTalking,
		}),
		schema: VoiceCallShared,
		receives: [
			"PressedMute",
			"PressedDeafen",
			"PressedLeave",
			"PressedCamera",
			"PressedScreenShare",
			"OpenedStage",
			"ClosedStage",
			"LeftPage",
			"ChangedPeerVolume",
			"ToggledPeerMute",
			"PickedInput",
			"PickedOutput",
			"PickedCamera",
			"PickedNoise",
			"PickedInputMode",
			"ChangedSensitivity",
			"PickedTalkKey",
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
	// The mic's settings are the device's, from the last page: they arrive as the call starts.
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
		const start = (call: Call): VoiceStart => ({
			channelId: call.channelId,
			name: call.name,
			muted: isMicOff(model),
			deafened: model.isDeafened,
			inputId: model.inputId,
			outputId: model.outputId,
			cameraId: model.cameraId,
			peerVolumes: peerVolumesOf(model),
			noise: model.noise,
			input: inputOf(model),
		})
		const announced = announcedChannelOf(call)
		// The key is listened for only while it can open a mic: a connected call, in push to talk.
		const talkKey = call?.phase === "Connected" && model.inputMode === "pushToTalk" ? model.talkKey : ""

		return [
			Subscription.make("settings", [], () =>
				Stream.fromEffect(loadVoiceSettings).pipe(
					Stream.map((settings) => VoiceCallMessage.LoadedSettings({ settings })),
				),
			),
			Subscription.make("requests", [], () =>
				fromHost((host) => host.requests).pipe(
					Stream.map((request) =>
						Match.valueTags(request, {
							JoinVoice: ({ channelId, name }) =>
								VoiceCallMessage.RequestedJoin({ channelId, name }),
							ShowVoiceCall: ({ channelId }) => VoiceCallMessage.RequestedStage({ channelId }),
							LeaveVoice: ({ channelId }) => VoiceCallMessage.RequestedLeave({ channelId }),
							SetVoiceMuted: ({ muted }) => VoiceCallMessage.RequestedMute({ muted }),
						}),
					),
				),
			),
			// Emits nothing: when the call's owner goes (signing out), what it last reported of the
			// call goes with it, so no header is left saying "In call".
			Subscription.make("presence", [], () =>
				fromHost(() => Stream.never).pipe(
					Stream.ensuring(
						Effect.flatMap(Effect.service(CallHost), (host) => host.reportPresence(null)),
					),
				),
			),
			// Runs while the call has credentials; a new session (or none) ends the old one.
			Subscription.make(
				"session",
				[call === null || credentials === null ? -1 : call.session],
				([id]) =>
					id === -1 || call === null || credentials === null
						? Stream.empty
						: Stream.unwrap(
								Effect.map(Effect.service(CallMedia), (media) =>
									media.session(credentials, start(call)),
								),
							).pipe(
								Stream.map((event) => VoiceCallMessage.ReceivedEvent({ session: id, event })),
								Stream.catchTag("CallJoinError", (error) =>
									Stream.make(
										VoiceCallMessage.FailedJoin({
											session: id,
											reason: joinFailureOf(error.reason),
											detail: error.message,
										}),
									),
								),
							),
			),
			Subscription.make("pushToTalk", [talkKey], ([key]) =>
				key === ""
					? Stream.empty
					: fromHost((host) => host.talkSignals(key)).pipe(
							Stream.map((signal) =>
								signal === "press"
									? VoiceCallMessage.PressedTalk()
									: VoiceCallMessage.ReleasedTalk(),
							),
						),
			),
			// Everyone's sidebar shows who is in this call (`announce.ts`): the server is told while
			// this call is connected.
			Subscription.make("announce", [announced ?? ""], () =>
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
