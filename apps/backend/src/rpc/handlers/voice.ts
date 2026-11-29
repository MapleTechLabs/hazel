import { CurrentUser, withRemapDbErrors } from "@hazel/domain"
import { VoiceRpcs } from "@hazel/domain/rpc"
import { ChannelId } from "@hazel/schema"
import { Effect, Layer, Option } from "effect"
import { currentObject } from "../../lib/current-object"
import { withAnnotatedScope, withPolicyUnauthorized } from "../../lib/policy-utils"
import { ChannelViewers } from "../../services/channel-viewers"
import { LiveKit, type VoiceParticipant, voiceRoomOf } from "../../services/livekit"
import { beatVoiceSession, endVoiceSession } from "../../worker/objects/channel/voice"

/**
 * The channel whose call a join enters: the object's own channel. A Connect guest mount is the
 * host channel seen from another org (same messages, same object), so its readers share the host's
 * call, as they share its messages. Outside an object: the payload's channel.
 *
 * The same channel names the room someone who loses access is removed from
 * (`worker/objects/effects/voice-effects.ts`).
 */
const callChannelOf = (channelId: ChannelId) =>
	Effect.map(currentObject, (object) =>
		Option.match(object, {
			onNone: () => channelId,
			onSome: ({ kind, id }) => (kind === "channel" ? ChannelId.make(id) : channelId),
		}),
	)

const participantOf = (user: CurrentUser.Schema): VoiceParticipant => {
	const name = [user.firstName, user.lastName].filter((part) => part !== undefined && part !== "").join(" ")
	return {
		identity: user.id,
		name: name === "" ? (user.email.split("@")[0] ?? user.email) : name,
		avatarUrl: user.avatarUrl ?? null,
	}
}

/**
 * In the channel's `ChannelObject` (`rpc/routing.ts`), for a reader of the channel.
 *
 * `voice.join`: LiveKit's URL and an access token for the channel's room. The token opens a
 * connection for 10 minutes; once the caller stops being a reader, the object takes them out of the
 * room (`revokeVoiceAccess`, `worker/objects/channel/voice.ts`).
 *
 * `voice.heartbeat` and `voice.leave`: who is in the call, as the clients say
 * (`worker/objects/channel/voice.ts`). The object's sessions are its own channel's, so a Connect
 * guest mount's readers are listed in their host's call, as `callChannelOf` joins them to it.
 */
export const VoiceRpcLive = VoiceRpcs.toLayer(
	Effect.gen(function* () {
		const channelViewers = yield* ChannelViewers
		const liveKit = yield* LiveKit

		/** The caller reads `channelId` here (its own object, or its Connect host's). */
		const requireReader = (action: "join" | "heartbeat" | "leave", channelId: ChannelId) =>
			withPolicyUnauthorized(
				"Voice",
				action,
				withAnnotatedScope((scope) => Effect.asVoid(channelViewers.require(channelId, scope))),
			)

		return {
			"voice.join": ({ channelId }) =>
				Effect.gen(function* () {
					yield* requireReader("join", channelId)
					const participant = participantOf(yield* CurrentUser.Context)
					const roomName = voiceRoomOf(yield* callChannelOf(channelId))
					const { url, token } = yield* liveKit.accessToken(roomName, participant)
					return { url, token, roomName }
				}).pipe(
					withRemapDbErrors("Voice", "select"),
					Effect.withSpan("Voice.join", { attributes: { "channel.id": channelId } }),
				),
			"voice.heartbeat": ({ channelId, clientId }) =>
				Effect.gen(function* () {
					yield* requireReader("heartbeat", channelId)
					const user = yield* CurrentUser.Context
					yield* beatVoiceSession(user.id, clientId)
				}).pipe(
					withRemapDbErrors("Voice", "update"),
					Effect.withSpan("Voice.heartbeat", { attributes: { "channel.id": channelId } }),
				),
			"voice.leave": ({ channelId, clientId }) =>
				Effect.gen(function* () {
					yield* requireReader("leave", channelId)
					const user = yield* CurrentUser.Context
					yield* endVoiceSession(user.id, clientId)
				}).pipe(
					withRemapDbErrors("Voice", "delete"),
					Effect.withSpan("Voice.leave", { attributes: { "channel.id": channelId } }),
				),
		}
	}),
).pipe(Layer.provide(LiveKit.layer))
