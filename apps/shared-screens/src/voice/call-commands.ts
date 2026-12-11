/**
 * The voice call's Commands (`VoiceCall.ts`): the server's credentials and presence, the running
 * session, and what the host keeps, plays and shows (`host.ts`).
 */
import { Command, Component } from "@effect/ui"
import { HazelRpc } from "@hazel/client-data"
import { ChannelId } from "@hazel/schema"
import { Effect, Layer, Schema } from "effect"
import { VoiceCallGlance } from "../app/voice"
import { VoiceAnnouncer } from "./announce"
import { type JoinFailure, VoiceCallMessage } from "./call-state"
import { VoiceCue } from "./cues"
import { CallHost } from "./host"
import { CallMedia } from "./media"
import { VoiceControl } from "./protocol"
import { encodeVoiceSettings, VoiceSettings } from "./settings"

/** `voice.join`, settled into the call's next Message. */
export class FetchVoiceCredentials extends Command.Service<FetchVoiceCredentials>()(
	"hazel/voice/FetchVoiceCredentials",
	{
		args: { session: Schema.Finite, channelId: ChannelId },
		success: VoiceCallMessage,
	},
) {
	static readonly layer = this.toLayer(
		Effect.map(Effect.service(HazelRpc), (rpc) => ({ session, channelId }) => {
			const failed = (reason: JoinFailure, detail: string) =>
				Effect.succeed(VoiceCallMessage.FailedJoin({ session, reason, detail }))
			return rpc("voice.join", { channelId }).pipe(
				Effect.map((credentials) => VoiceCallMessage.SucceededCredentials({ session, credentials })),
				Effect.catchTags({
					VoiceNotConfiguredError: () => failed("NotConfigured", ""),
					UnauthorizedError: () => failed("Unauthorized", ""),
				}),
				// BOUNDARY: transport and server failures all read as "the server could not" here.
				Effect.tapError((error) => Effect.logWarning("voice.join failed", error)),
				Effect.catch((error) => failed("Server", String(error))),
			)
		}),
	)
}

/** What the running session is asked, in order (`CallMedia.control`). */
export class SendVoiceControls extends Command.Service<SendVoiceControls>()("hazel/voice/SendVoiceControls", {
	args: { controls: Schema.Array(VoiceControl) },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(CallMedia),
			(media) =>
				({ controls }) =>
					Effect.as(Effect.forEach(controls, media.control, { discard: true }), Component.noop),
		),
	)
}

/** The mic's settings, kept for the next page (`settings.ts`). */
export class SaveVoiceSettings extends Command.Service<SaveVoiceSettings>()("hazel/voice/SaveVoiceSettings", {
	args: { settings: VoiceSettings },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(CallHost),
			(host) =>
				({ settings }) =>
					Effect.as(host.settings.write(encodeVoiceSettings(settings)), Component.noop),
		),
	)
}

/** The call at a glance, to whatever shows it outside the call (`CallHost.reportPresence`). */
export class ReportVoicePresence extends Command.Service<ReportVoicePresence>()(
	"hazel/voice/ReportVoicePresence",
	{ args: { call: Schema.NullOr(VoiceCallGlance) }, success: Component.Noop },
) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(CallHost),
			(host) =>
				({ call }) =>
					Effect.as(host.reportPresence(call), Component.noop),
		),
	)
}

/** A call's sound (`cues.ts`, `CallHost.playCue`), at the app's sound volume. */
export class PlayVoiceCue extends Command.Service<PlayVoiceCue>()("hazel/voice/PlayVoiceCue", {
	args: { cue: VoiceCue, volume: Schema.Finite },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.service(CallHost),
			(host) =>
				({ cue, volume }) =>
					Effect.as(host.playCue(cue, volume), Component.noop),
		),
	)
}

/**
 * The call's Commands, on the app's RPC client, the media the host runs calls on (`CallMedia`) and
 * the host itself (`CallHost`).
 */
export const voiceCallLayer = Layer.mergeAll(
	VoiceAnnouncer.layer,
	FetchVoiceCredentials.layer,
	SendVoiceControls.layer,
	SaveVoiceSettings.layer,
	PlayVoiceCue.layer,
	ReportVoicePresence.layer,
)
