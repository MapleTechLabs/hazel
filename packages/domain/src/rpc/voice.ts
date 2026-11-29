import { ChannelId } from "@hazel/schema"
import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { InternalServerError, UnauthorizedError } from "../errors"
import { RequiredScopes } from "../scopes/required-scopes"
import { AuthMiddleware } from "./middleware"

/**
 * A channel's voice call, on one of two hosted media providers (being compared): LiveKit, or
 * Cloudflare RealtimeKit. The api never carries media: `voice.join` checks the caller reads the
 * channel and hands back what that provider's client SDK needs to join the channel's room.
 */
export const VoiceProvider = Schema.Literals(["livekit", "realtimekit"])
export type VoiceProvider = typeof VoiceProvider.Type

/** LiveKit: the server's WebSocket URL and an access token (a JWT scoped to the channel's room). */
export class LiveKitCredentials extends Schema.TaggedClass<LiveKitCredentials>()("LiveKit", {
	url: Schema.String,
	token: Schema.String,
	roomName: Schema.String,
}) {}

/** RealtimeKit: a participant's auth token for the channel's meeting. */
export class RealtimeKitCredentials extends Schema.TaggedClass<RealtimeKitCredentials>()("RealtimeKit", {
	authToken: Schema.String,
	meetingId: Schema.String,
}) {}

export const VoiceCredentials = Schema.Union([LiveKitCredentials, RealtimeKitCredentials])
export type VoiceCredentials = typeof VoiceCredentials.Type

/** The provider's keys are not set on this stage. */
export class VoiceProviderNotConfiguredError extends Schema.TaggedError<
	VoiceProviderNotConfiguredError,
	{ readonly brand: unique symbol }
>()("VoiceProviderNotConfiguredError", { provider: VoiceProvider }) {}

/** The provider's API refused or failed the request (RealtimeKit's REST API). */
export class VoiceProviderError extends Schema.TaggedError<
	VoiceProviderError,
	{ readonly brand: unique symbol }
>()("VoiceProviderError", {
	provider: VoiceProvider,
	message: Schema.String,
}) {}

export class VoiceRpcs extends RpcGroup.make(
	/**
	 * Credentials to join `channelId`'s voice room on `provider`, for a reader of the channel. Runs
	 * in the channel's `ChannelObject`; the room is the channel (a thread is its own room).
	 */
	Rpc.make("voice.join", {
		payload: Schema.Struct({ channelId: ChannelId, provider: VoiceProvider }),
		success: VoiceCredentials,
		error: Schema.Union([
			VoiceProviderNotConfiguredError,
			VoiceProviderError,
			UnauthorizedError,
			InternalServerError,
		]),
	})
		.annotate(RequiredScopes, ["channels:read"])
		.middleware(AuthMiddleware),
) {}
