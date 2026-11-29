import { ChannelId } from "@hazel/schema"
import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { InternalServerError, UnauthorizedError } from "../errors"
import { RequiredScopes } from "../scopes/required-scopes"
import { AuthMiddleware } from "./middleware"

/**
 * A channel's voice call, on LiveKit (Cloud or self-hosted). The api never carries media:
 * `voice.join` checks the caller reads the channel and hands back what LiveKit's client SDK needs
 * to join the channel's room.
 */

/** The LiveKit server's WebSocket URL and an access token (a JWT scoped to the channel's room). */
export const VoiceCredentials = Schema.Struct({
	url: Schema.String,
	token: Schema.String,
	roomName: Schema.String,
})
export type VoiceCredentials = typeof VoiceCredentials.Type

/** How often a client in a call says so (`voice.heartbeat`). */
export const VOICE_HEARTBEAT_MS = 15_000

/** How long a call lists someone it has not heard from: two missed heartbeats and some slack. */
export const VOICE_PRESENCE_TTL_MS = 45_000

/** The client (a tab, an app) a user is in a call on: its own random id, made once per load. */
export const VoiceClientId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))

/** LiveKit's keys are not set on this stage. */
export class VoiceNotConfiguredError extends Schema.TaggedError<
	VoiceNotConfiguredError,
	{ readonly brand: unique symbol }
>()("VoiceNotConfiguredError", {}) {}

export class VoiceRpcs extends RpcGroup.make(
	/**
	 * Credentials to join `channelId`'s voice room, for a reader of the channel. Runs in the
	 * channel's `ChannelObject`; the room is the channel (a thread is its own room).
	 */
	Rpc.make("voice.join", {
		payload: Schema.Struct({ channelId: ChannelId }),
		success: VoiceCredentials,
		error: Schema.Union([VoiceNotConfiguredError, UnauthorizedError, InternalServerError]),
	})
		.annotate(RequiredScopes, ["channels:read"])
		.middleware(AuthMiddleware),

	/**
	 * "I am in `channelId`'s call", from the client while it is connected: the first one lists the
	 * caller in the call, later ones (every `VOICE_HEARTBEAT_MS`) keep it listed. A call nobody says
	 * this for within `VOICE_PRESENCE_TTL_MS` drops the caller. For a reader of the channel; runs in
	 * the channel's `ChannelObject`.
	 */
	Rpc.make("voice.heartbeat", {
		payload: Schema.Struct({ channelId: ChannelId, clientId: VoiceClientId }),
		success: Schema.Void,
		error: Schema.Union([UnauthorizedError, InternalServerError]),
	})
		.annotate(RequiredScopes, ["channels:read"])
		.middleware(AuthMiddleware),

	/**
	 * The caller left `channelId`'s call. Only the client it is in the call on ends it: a tab
	 * LiveKit dropped for another one of the same user leaves that one listed.
	 */
	Rpc.make("voice.leave", {
		payload: Schema.Struct({ channelId: ChannelId, clientId: VoiceClientId }),
		success: Schema.Void,
		error: Schema.Union([UnauthorizedError, InternalServerError]),
	})
		.annotate(RequiredScopes, ["channels:read"])
		.middleware(AuthMiddleware),
) {}
