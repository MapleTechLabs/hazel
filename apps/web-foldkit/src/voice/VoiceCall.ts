// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The web's voice call: the bar over the app while a call runs, and the call itself. It lives in
 * the root (`root/app.ts`), so moving between channels keeps the call.
 *
 * A channel header's Voice menu sends `JoinVoice` (`shared-screens/src/app/requests.ts`); this reads
 * it off the bus, asks `voice.join` for the provider's credentials and runs `engine.session` while
 * the call lasts. Joining again (another channel, or the other provider) replaces the call.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import {
	type VoiceCredentials,
	VoiceCredentials as VoiceCredentialsSchema,
	VoiceProvider,
} from "@hazel/domain/rpc"
import { ShowToast } from "@hazel/shared-screens/app/requests"
import { ChannelId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Schema, Stream } from "effect"
import { eventsOf, publish } from "../root/bus"
import { session, VoiceEvent, VoicePeer } from "./engine"

const PROVIDER_LABEL = { livekit: "LiveKit", realtimekit: "RealtimeKit" } as const satisfies Record<
	VoiceProvider,
	string
>

/** Why a join failed, for its toast. */
const JoinFailure = Schema.Literals(["NotConfigured", "Unauthorized", "Provider", "Media"])
type JoinFailure = typeof JoinFailure.Type

export const VoiceCallMessage = UiSchema.TaggedEnum({
	RequestedJoin: { channelId: ChannelId, provider: VoiceProvider },
	SucceededCredentials: { session: Schema.Finite, credentials: VoiceCredentialsSchema },
	FailedJoin: { session: Schema.Finite, reason: JoinFailure, detail: Schema.String },
	ReceivedEvent: { session: Schema.Finite, event: VoiceEvent },
	PressedMute: {},
	PressedLeave: {},
})
export type VoiceCallMessage = typeof VoiceCallMessage.Type

const Call = Schema.Struct({
	/** Bumped by every join, so answers and events of a replaced call are dropped. */
	session: Schema.Finite,
	channelId: ChannelId,
	provider: VoiceProvider,
	phase: Schema.Literals(["Joining", "Connected", "Reconnecting"]),
	/** Null until `voice.join` answers; then the session runs. */
	credentials: Schema.NullOr(VoiceCredentialsSchema),
	isMuted: Schema.Boolean,
	peers: Schema.Array(VoicePeer),
})
type Call = typeof Call.Type

export const VoiceCallModel = Schema.Struct({ call: Schema.NullOr(Call), sessions: Schema.Finite })
export type VoiceCallModel = typeof VoiceCallModel.Type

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

/** The mic switch, to the running session (`engine.ts` reads it off the bus). */
export class SetVoiceMuted extends Command.Service<SetVoiceMuted>()("hazel/voice/SetVoiceMuted", {
	args: { muted: Schema.Boolean },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ muted }) =>
			Effect.sync(() => {
				publish({ _tag: "VoiceControl", muted })
				return Component.noop
			}),
		),
	)
}

const failureToast = (provider: VoiceProvider, reason: JoinFailure, detail: string) => {
	const name = PROVIDER_LABEL[provider]
	return Match.value(reason).pipe(
		Match.when("NotConfigured", () => ({
			title: `${name} isn't set up`,
			description: "Add its keys to the api's env.",
		})),
		Match.when("Unauthorized", () => ({
			title: "Couldn't join voice",
			description: "You don't have access to this channel.",
		})),
		Match.when("Media", () => ({
			title: `Couldn't join on ${name}`,
			description: detail || "Check microphone access.",
		})),
		Match.when("Provider", () => ({
			title: `Couldn't join on ${name}`,
			description: detail || "Please try again.",
		})),
		Match.exhaustive,
	)
}

const peerRow = (h: Hazel.H<VoiceCallMessage>, peer: VoicePeer) =>
	h.stack
		.key(peer.id)
		.axis("horizontal")
		.density("tight")
		.align("center")
		.children(
			h.avatar
				.name(peer.name)
				.src(peer.avatarUrl ?? undefined)
				.size("xsmall")
				.presence(peer.isSpeaking ? "online" : "none"),
			h.text
				.role("caption")
				.tone(peer.isSpeaking ? "success" : peer.isMuted ? "subtle" : "default")
				.truncate()
				.children(peer.isSelf ? `${peer.name} (you)` : peer.name),
			peer.isMuted ? h.icon.name("volume-mute") : null,
		)

export const VoiceCall = Hazel.component({
	name: "VoiceCall",
	props: Schema.Struct({}),
	model: VoiceCallModel,
	message: VoiceCallMessage,
}).make({
	init: () => ({ call: null, sessions: 0 }),
	update: {
		RequestedJoin: ($, { channelId, provider }) => {
			const current = $.model.call
			if (current !== null && current.channelId === channelId && current.provider === provider) {
				return $.model
			}
			const next = $.model.sessions + 1
			return $.set({
				sessions: next,
				call: {
					session: next,
					channelId,
					provider,
					phase: "Joining",
					credentials: null,
					isMuted: false,
					peers: [],
				},
			}).run(FetchVoiceCredentials.make({ session: next, channelId, provider }))
		},
		SucceededCredentials: ($, { session: id, credentials }) =>
			$.model.call?.session !== id
				? $.model
				: $.evolve({ call: (call) => (call === null ? null : { ...call, credentials }) }),
		FailedJoin: ($, { session: id, reason, detail }) => {
			const call = $.model.call
			if (call?.session !== id) return $.model
			return $.evolve({ call: () => null }).run(
				ShowToast.make({
					toast: { intent: "error", ...failureToast(call.provider, reason, detail) },
				}),
			)
		},
		ReceivedEvent: ($, { session: id, event }) => {
			const call = $.model.call
			if (call === null || call.session !== id) return $.model
			return Match.valueTags(event, {
				Connected: ({ peers }) =>
					$.evolve({ call: () => ({ ...call, phase: "Connected" as const, peers }) }),
				ChangedPeers: ({ peers }) =>
					$.evolve({
						call: () => ({
							...call,
							peers,
							isMuted: peers.find((peer) => peer.isSelf)?.isMuted ?? call.isMuted,
						}),
					}),
				Reconnecting: () => $.evolve({ call: () => ({ ...call, phase: "Reconnecting" as const }) }),
				Ended: () =>
					$.evolve({ call: () => null }).run(
						ShowToast.make({
							toast: { intent: "info", title: "Left the voice call", description: null },
						}),
					),
			})
		},
		PressedMute: ($) => {
			const call = $.model.call
			if (call === null || call.phase !== "Connected") return $.model
			return $.evolve({ call: () => ({ ...call, isMuted: !call.isMuted }) }).run(
				SetVoiceMuted.make({ muted: !call.isMuted }),
			)
		},
		PressedLeave: ($) => $.evolve({ call: () => null }),
	},
	subscriptions: ({ model }) => {
		const call = model.call
		const credentials = call?.credentials ?? null
		return [
			Subscription.make("joinRequests", [], () =>
				eventsOf("AppRequest").pipe(
					Stream.map(({ request }) => request),
					Stream.filter((request) => request._tag === "JoinVoice"),
					Stream.map(({ channelId, provider }) =>
						VoiceCallMessage.RequestedJoin({ channelId, provider }),
					),
				),
			),
			// Runs while the call has credentials; a new session (or none) ends the old one.
			Subscription.make(
				"session",
				[call === null || credentials === null ? -1 : call.session],
				([id]) =>
					id === -1 || credentials === null
						? Stream.empty
						: session(credentials).pipe(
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
		]
	},
	view: (h, model) => {
		const call = model.call
		if (call === null) return h.stack
		const status =
			call.phase === "Joining"
				? "Connecting…"
				: call.phase === "Reconnecting"
					? "Reconnecting…"
					: `${call.peers.length} in call`
		return h.frame.surface("overlay").children(
			h.stack
				.axis("horizontal")
				.density("cozy")
				.align("center")
				.children(
					h.stack
						.density("none")
						.children(
							h.text
								.role("label")
								.strong()
								.children(`Voice · ${PROVIDER_LABEL[call.provider]}`),
							h.text.role("caption").tone("muted").children(status),
						),
					h.stack
						.axis("horizontal")
						.density("compact")
						.align("center")
						.children(...call.peers.map((peer) => peerRow(h, peer))),
					h.button
						.key("mute")
						.label(call.isMuted ? "Unmute" : "Mute")
						.icon(call.isMuted ? "volume-mute" : "volume")
						.iconOnly()
						.selected(call.isMuted)
						.disabled(call.phase !== "Connected")
						.variant("secondary")
						.size("small")
						.on("press", VoiceCallMessage.PressedMute()),
					h.button
						.key("leave")
						.label("Leave call")
						.icon("leave")
						.iconOnly()
						.variant("danger")
						.size("small")
						.on("press", VoiceCallMessage.PressedLeave()),
				),
		)
	},
})

/** The bar's Commands, on the app's RPC client. */
export const voiceCallLayer = Layer.mergeAll(FetchVoiceCredentials.layer, SetVoiceMuted.layer)
