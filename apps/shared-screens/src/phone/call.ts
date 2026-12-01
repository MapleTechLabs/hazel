// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The phone's own voice call, as the shell draws it (`PhoneShell`): its bar over the tab bar on
 * every tab (`callBar`, the tab bar's `accessory`) and its full view in a sheet (`callView`). The
 * host runs the call (`PhoneCall`: the iOS app's `script/voice.ts` on LiveKit's Swift SDK) and the
 * shell reads it; a host without calls provides none, and the shell draws no call.
 */
import { UiSchema } from "@effect/ui"
import type { Hazel } from "@hazel/ui/vocabulary/index"
import type { IconName } from "@hazel/ui/vocabulary/options"
import { ChannelId } from "@hazel/schema"
import { Context, Match, Schema, type Effect, type Stream } from "effect"

export const PhoneCallPeer = Schema.Struct({
	/** The user id (LiveKit's identity). */
	id: Schema.String,
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
	isSelf: Schema.Boolean,
	isMuted: Schema.Boolean,
	isDeafened: Schema.Boolean,
	isSpeaking: Schema.Boolean,
})
export type PhoneCallPeer = typeof PhoneCallPeer.Type

/** Where the call can play: the phone's speaker or receiver, a Bluetooth or wired headset. */
export const PhoneCallOutput = Schema.Struct({
	id: Schema.String,
	label: Schema.String,
	kind: Schema.Literals(["speaker", "receiver", "bluetooth", "wired"]),
})
export type PhoneCallOutput = typeof PhoneCallOutput.Type

export const PhoneCallState = Schema.Struct({
	channelId: ChannelId,
	/** The channel's title when the call was joined. */
	name: Schema.String,
	phase: Schema.Literals(["Joining", "Connected", "Reconnecting"]),
	/** Everyone in the call, the user first; empty until it has connected. */
	peers: Schema.Array(PhoneCallPeer),
	isMuted: Schema.Boolean,
	isDeafened: Schema.Boolean,
	outputs: Schema.Array(PhoneCallOutput),
	/** The output playing now (an `outputs` id); null before the call has the audio. */
	output: Schema.NullOr(Schema.String),
	/** The system would not give the mic: the call goes on, listening only. */
	isMicDenied: Schema.Boolean,
})
export type PhoneCallState = typeof PhoneCallState.Type

/** What the call's controls ask of it. */
export const CallAction = UiSchema.TaggedEnum({
	Mute: { muted: Schema.Boolean },
	Deafen: { deafened: Schema.Boolean },
	Leave: {},
	Output: { id: Schema.String },
})
export type CallAction = typeof CallAction.Type

export class PhoneCall extends Context.Service<
	PhoneCall,
	{
		/** The call now (null: none), then each change. */
		readonly call: Stream.Stream<PhoneCallState | null>
		readonly control: (action: CallAction) => Effect.Effect<void>
	}
>()("hazel/phone/PhoneCall") {}

/** The call's state in a word or two, then who is in it. */
export const callStatus = (call: PhoneCallState): string =>
	Match.value(call.phase).pipe(
		Match.when("Joining", () => "Connecting…"),
		Match.when("Reconnecting", () => "Reconnecting…"),
		Match.when("Connected", () =>
			call.peers.length <= 1
				? "Only you"
				: `${call.peers.length} ${call.peers.length === 1 ? "person" : "people"}`,
		),
		Match.exhaustive,
	)

/** A peer's state, said under their name: muted, deafened, speaking. */
export const peerDetail = (peer: PhoneCallPeer): string | undefined =>
	peer.isDeafened ? "Deafened" : peer.isMuted ? "Muted" : peer.isSpeaking ? "Speaking" : undefined

const outputIcon = (kind: PhoneCallOutput["kind"]): IconName =>
	Match.value(kind).pipe(
		Match.when("speaker", () => "volume" as const),
		Match.when("receiver", () => "phone" as const),
		Match.when("bluetooth", () => "headphones" as const),
		Match.when("wired", () => "headphones" as const),
		Match.exhaustive,
	)

/** What the call's surfaces report; the shell maps them to its own Messages. */
export interface CallMessages<Msg> {
	readonly action: (action: CallAction) => Msg
	/** The bar was pressed: the full view. */
	readonly open: Msg
	/** The full view was swiped away. */
	readonly close: Msg
}

/** The mic: pressed is off. Deafened, the mic is off too, and pressing brings both back. */
const muteButton = <Msg>(h: Hazel.H<Msg>, call: PhoneCallState, on: CallMessages<Msg>) => {
	const isOff = call.isMuted || call.isDeafened || call.isMicDenied
	return h.button
		.key("mute")
		.label(call.isMicDenied ? "Microphone not allowed" : isOff ? "Unmute" : "Mute")
		.icon(isOff ? "microphone-off" : "microphone")
		.iconOnly()
		.toggle()
		.selected(isOff)
		.destructive(isOff)
		.disabled(call.phase !== "Connected" || call.isMicDenied)
		.variant("ghost")
		.size("regular")
		.on("press", on.action(CallAction.Mute({ muted: !isOff })))
}

const deafenButton = <Msg>(h: Hazel.H<Msg>, call: PhoneCallState, on: CallMessages<Msg>) =>
	h.button
		.key("deafen")
		.label(call.isDeafened ? "Undeafen" : "Deafen")
		.icon(call.isDeafened ? "headphones-off" : "headphones")
		.iconOnly()
		.toggle()
		.selected(call.isDeafened)
		.destructive(call.isDeafened)
		.disabled(call.phase !== "Connected")
		.variant("ghost")
		.size("regular")
		.on("press", on.action(CallAction.Deafen({ deafened: !call.isDeafened })))

/** Where the call plays: the system's menu of the outputs there are, the current one checked. */
const outputMenu = <Msg>(h: Hazel.H<Msg>, call: PhoneCallState, on: CallMessages<Msg>) => {
	const current = call.outputs.find((output) => output.id === call.output)
	return h.menu
		.key("output")
		.label("Audio output")
		.entries([
			{
				title: "Audio output",
				entries: call.outputs.map((output) => ({
					id: output.id,
					label: output.label,
					icon: outputIcon(output.kind),
					checked: output.id === call.output,
				})),
			},
		])
		.on("select", ({ id }) => on.action(CallAction.Output({ id })))
		.trigger(
			h.button
				.key("output")
				.label(current === undefined ? "Audio output" : `Audio output: ${current.label}`)
				.icon(current === undefined ? "volume" : outputIcon(current.kind))
				.iconOnly()
				.disabled(call.outputs.length === 0)
				.variant("ghost")
				.size("regular"),
		)
}

const leaveButton = <Msg>(h: Hazel.H<Msg>, on: CallMessages<Msg>, weight: "quiet" | "loud") =>
	h.button
		.key("leave")
		.label("Leave call")
		.icon("phone-down")
		.iconOnly()
		.destructive(weight === "quiet")
		.variant(weight === "loud" ? "danger" : "ghost")
		.size("regular")
		.on("press", on.action(CallAction.Leave()))

/**
 * The call in one row, over the tab bar: where it is and how many are in it (the row opens the full
 * view), the mic and hanging up, at a thumb's size.
 */
export const callBar = <Msg>(h: Hazel.H<Msg>, call: PhoneCallState, on: CallMessages<Msg>) => {
	const speaking = call.peers.find((peer) => peer.isSpeaking && !peer.isSelf)
	return h.stack
		.key("call-bar")
		.axis("horizontal")
		.density("compact")
		.align("center")
		.children(
			h.item
				.key("where")
				.title(call.name)
				.subtitle(speaking === undefined ? callStatus(call) : `${speaking.name} is speaking`)
				.emphasized()
				.leading(
					h.icon
						.name(call.phase === "Connected" ? "signal" : "signal-low")
						.tint(
							call.phase === "Reconnecting"
								? "orange"
								: call.phase === "Joining"
									? "muted"
									: "green",
						),
				)
				.on("press", on.open),
			muteButton(h, call, on),
			leaveButton(h, on, "quiet"),
		)
}

/** How the others get in, said while nobody else is here. */
const ALONE_HINT = "Waiting for others to join"

/**
 * The call in full, in a sheet: everyone's tile (their avatar, ringed while they speak, their mic and
 * sound marks), then the controls: the mic, deafen, where it plays, and hanging up.
 */
export const callView = <Msg>(
	h: Hazel.H<Msg>,
	call: PhoneCallState,
	on: CallMessages<Msg>,
	options: { readonly persistent?: boolean } = {},
) => {
	const tiles = call.peers.map((peer) =>
		h.callTile
			.key(peer.id)
			.label(peer.isSelf ? `${peer.name} (you)` : peer.name)
			.detail(peerDetail(peer))
			.speaking(peer.isSpeaking)
			.marks(
				peer.isMuted || peer.isDeafened ? h.icon.key("mic").name("microphone-off").tint("red") : null,
				peer.isDeafened ? h.icon.key("sound").name("headphones-off").tint("red") : null,
			)
			.children(
				h.avatar
					.key("avatar")
					.name(peer.name)
					.src(peer.avatarUrl ?? undefined)
					.size("xlarge"),
			),
	)
	return (
		h.sheet
			.key("call")
			.open(true)
			.title(call.name)
			.detent("large")
			.fill()
			// Where nothing else reaches the call (no tab bar for its bar), only leaving closes it.
			.persistent(options.persistent === true)
			.on("dismiss", on.close)
			.children(
				h.callStage
					.label(`Call in ${call.name}`)
					.header(
						h.text
							.key("status")
							.role("caption")
							.tone(call.phase === "Reconnecting" ? "warning" : "muted")
							.children(callStatus(call)),
					)
					.tiles(
						...(tiles.length === 0
							? [
									h.progress
										.key("joining")
										.style("spinner")
										.indeterminate()
										.label(callStatus(call)),
								]
							: tiles),
					)
					.controls(
						h.stack
							.key("controls")
							.density("compact")
							.align("center")
							.children(
								call.phase === "Connected" && call.peers.length === 1
									? h.text.key("hint").role("caption").tone("muted").children(ALONE_HINT)
									: null,
								call.isMicDenied
									? h.text
											.key("mic")
											.role("caption")
											.tone("warning")
											.children("Allow the microphone in Settings to talk")
									: null,
								h.stack
									.key("buttons")
									.axis("horizontal")
									.density("compact")
									.align("center")
									// Centred: a spacer either side.
									.children(
										h.spacer.key("start"),
										muteButton(h, call, on),
										deafenButton(h, call, on),
										outputMenu(h, call, on),
										leaveButton(h, on, "loud"),
										h.spacer.key("end"),
									),
							),
					),
			)
	)
}
