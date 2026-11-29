import { CurrentUser, withRemapDbErrors } from "@hazel/domain"
import { LiveKitCredentials, RealtimeKitCredentials, VoiceRpcs } from "@hazel/domain/rpc"
import { ChannelId } from "@hazel/schema"
import { Effect, Layer, Match, Option } from "effect"
import { currentObject } from "../../lib/current-object"
import { withAnnotatedScope, withPolicyUnauthorized } from "../../lib/policy-utils"
import { ChannelViewers } from "../../services/channel-viewers"
import { type VoiceParticipant, VoiceProviders } from "../../services/voice-providers"
import { claimObjectMeta, readObjectMeta } from "../../worker/objects/meta"

/** `_object_meta` key holding the conversation's RealtimeKit meeting, created on its first join. */
const REALTIMEKIT_MEETING = "voice.realtimekitMeetingId"

/**
 * The channel whose call a join enters: the object's own channel. A Connect guest mount is the
 * host channel seen from another org (same messages, same object), so its readers share the host's
 * call on both providers, as they share its messages. Outside an object: the payload's channel.
 */
const callChannelOf = (channelId: ChannelId) =>
	Effect.map(currentObject, (object) =>
		Option.match(object, {
			onNone: () => channelId,
			onSome: ({ kind, id }) => (kind === "channel" ? ChannelId.make(id) : channelId),
		}),
	)

/** The LiveKit room of a channel: one per channel, a thread its own. */
const liveKitRoomOf = (channelId: ChannelId) => `hazel-${channelId}`

const participantOf = (user: CurrentUser.Schema): VoiceParticipant => {
	const name = [user.firstName, user.lastName].filter((part) => part !== undefined && part !== "").join(" ")
	return {
		identity: user.id,
		name: name === "" ? (user.email.split("@")[0] ?? user.email) : name,
		avatarUrl: user.avatarUrl ?? null,
	}
}

/**
 * `voice.join`, in the channel's `ChannelObject` (`rpc/routing.ts`): a reader of the channel gets
 * credentials for the channel's room on the provider it picked. RealtimeKit needs a meeting made
 * through its API first; the object keeps the channel's in `_object_meta`, and a race between two
 * first joins keeps the first one stored (the loser's meeting is left unused).
 */
export const VoiceRpcLive = VoiceRpcs.toLayer(
	Effect.gen(function* () {
		const channelViewers = yield* ChannelViewers
		const providers = yield* VoiceProviders

		const realtimeKitMeeting = (channelId: ChannelId) =>
			Effect.gen(function* () {
				const stored = yield* readObjectMeta(REALTIMEKIT_MEETING)
				if (Option.isSome(stored)) return stored.value
				const created = yield* providers.createRealtimeKitMeeting(`hazel-${channelId}`)
				if (yield* claimObjectMeta(REALTIMEKIT_MEETING, created)) return created
				return Option.getOrElse(yield* readObjectMeta(REALTIMEKIT_MEETING), () => created)
			})

		return {
			"voice.join": ({ channelId, provider }) =>
				Effect.gen(function* () {
					yield* withPolicyUnauthorized(
						"Voice",
						"join",
						withAnnotatedScope((scope) =>
							Effect.asVoid(channelViewers.require(channelId, scope)),
						),
					)
					const participant = participantOf(yield* CurrentUser.Context)
					const callChannelId = yield* callChannelOf(channelId)
					return yield* Match.value(provider).pipe(
						Match.when("livekit", () =>
							Effect.map(
								providers.liveKitToken(liveKitRoomOf(callChannelId), participant),
								({ url, token }) =>
									new LiveKitCredentials({
										url,
										token,
										roomName: liveKitRoomOf(callChannelId),
									}),
							),
						),
						Match.when("realtimekit", () =>
							Effect.gen(function* () {
								const meetingId = yield* realtimeKitMeeting(callChannelId)
								const authToken = yield* providers.realtimeKitToken(meetingId, participant)
								return new RealtimeKitCredentials({ authToken, meetingId })
							}),
						),
						Match.exhaustive,
					)
				}).pipe(
					withRemapDbErrors("Voice", "select"),
					Effect.withSpan("Voice.join", {
						attributes: { "channel.id": channelId, "voice.provider": provider },
					}),
				),
		}
	}),
).pipe(Layer.provide(VoiceProviders.layer))
