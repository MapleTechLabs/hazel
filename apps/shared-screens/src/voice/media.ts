/**
 * The call's media, as every host provides it: joining LiveKit's room, the mic, the speaker, the
 * camera, a shared screen and the devices. The call component (`VoiceCall`) and its views only ever
 * talk to this; the web implements it on LiveKit's JS SDK (`apps/web/src/voice/livekit`), the phone
 * on its Swift SDK through the script's bridge (`apps/ios/script/voice.ts`).
 *
 * A call is a scoped resource: running `session` joins, and interrupting it leaves (the room, the
 * mic, every capture). What happens in the call comes back on the stream as `VoiceEvent`s, each one
 * carrying the call's state (who is in it, who speaks, their tracks); what the app asks of the
 * running call goes in through `control`, so no switch ever restarts it.
 */
import type { VoiceCredentials } from "@hazel/domain/rpc"
import { Context, type Effect, Schema, type Stream } from "effect"
import {
	MediaFailure,
	type NoiseMode,
	type VoiceCapabilities,
	type VoiceControl,
	type VoiceDevices,
	type VoiceEvent,
	VoiceMedia,
	type VoiceStart,
} from "./protocol"

/** Why a join failed on this device, as the toast says it. */
export const JoinFailureReason = Schema.Literals([
	/** The system or the browser refused the microphone. */
	"micBlocked",
	/** There is no microphone to open. */
	"micMissing",
	/** It took too long: a prompt nobody answers, or a server that does not answer. */
	"timedOut",
	/** Anything else: the server refused the token, the network gave up, the SDK failed. */
	"failed",
])
export type JoinFailureReason = typeof JoinFailureReason.Type

/** The call could not be joined; nothing of it is left running. */
export class CallJoinError extends Schema.TaggedError<CallJoinError, { readonly brand: unique symbol }>()(
	"CallJoinError",
	{
		reason: JoinFailureReason,
		/** What the SDK or the system said, for a toast's description and the logs. */
		message: Schema.String,
	},
) {}

/**
 * A camera or a screen did not start: refused, none to use, or failed. The running call reports it
 * as `VoiceEvent.MediaFailed`; a screen picker the user closed is no failure, and is no error.
 */
export class CallCaptureError extends Schema.TaggedError<
	CallCaptureError,
	{ readonly brand: unique symbol }
>()("CallCaptureError", {
	media: VoiceMedia,
	reason: MediaFailure,
}) {}

/**
 * A switch the SDK refused: a device that would not open, a mic it would not close. The call keeps
 * its last working state; the next change tries again.
 */
export class CallControlError extends Schema.TaggedError<
	CallControlError,
	{ readonly brand: unique symbol }
>()("CallControlError", {
	control: Schema.String,
	message: Schema.String,
}) {}

/** Every way the call's media fails. */
export type CallMediaError = CallJoinError | CallCaptureError | CallControlError

export class CallMedia extends Context.Service<
	CallMedia,
	{
		/**
		 * The call on `credentials`, while the stream runs: `Connected` once joined, then every change.
		 * Fails with `CallJoinError` when the join does; interrupting it leaves the call.
		 */
		readonly session: (
			credentials: VoiceCredentials,
			start: VoiceStart,
		) => Stream.Stream<VoiceEvent, CallJoinError>
		/**
		 * Asks the running session for `control`. In the order asked, except that the camera and a
		 * screen share wait on the system (a prompt, a picker) without holding anything else back.
		 * Nothing while no session is connected: a session that connects is told everything again.
		 */
		readonly control: (control: VoiceControl) => Effect.Effect<void>
		/** The microphones, speakers and cameras now, and again whenever one comes or goes. */
		readonly devices: Stream.Stream<VoiceDevices>
		/**
		 * The microphone `device`'s level (null: the system's), 0 to 1, while the stream runs, cleaned
		 * as `noise` cleans the call's mic. Nothing of it is sent to anyone.
		 */
		readonly inputLevels: (device: string | null, noise: NoiseMode) => Stream.Stream<number>
		/** What this device can do for the call: Krisp, a key to hold, sharing a screen. */
		readonly capabilities: Effect.Effect<VoiceCapabilities>
	}
>()("hazel/voice/CallMedia") {}
