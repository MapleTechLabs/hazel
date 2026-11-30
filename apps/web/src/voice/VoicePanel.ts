// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call where you can always reach it. `panel` sits over the account card in the sidebar, in two
 * rows: the status with its signal over the channel (a row that leads there) beside the way to the
 * call's full view, then your own avatar (ringed while you talk) and the call's buttons, the connection's
 * numbers among them. `bar` is the same call in one row, for a phone and for a wide screen with no
 * sidebar; it leaves the rarer buttons to the call view. Both read the call (`VoiceCall.ts`) and
 * draw nothing without one.
 */
import { UiSchema } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import {
	type CallActions,
	devicesPopover,
	leaveButton,
	signalOf,
	soundHint,
	statsRows,
	statusLabel,
	type Talk,
	talkOf,
	toggleButtons,
	verdict,
} from "./parts"
import { AudioSetting, type Call, settingMessage, VoiceCall, VoiceCallMessage } from "./VoiceCall"

export const VoicePanelMessage = UiSchema.TaggedEnum({
	PressedConnection: { session: Schema.Finite },
	DismissedStats: {},
	PressedDevices: { session: Schema.Finite },
	DismissedDevices: {},
	/** The way to the call's full view, or back from it while it is open. */
	PressedStage: { open: Schema.Boolean },
	PressedMute: {},
	PressedDeafen: {},
	PressedLeave: {},
	ChangedSetting: { setting: AudioSetting },
})
export type VoicePanelMessage = typeof VoicePanelMessage.Type

const M = VoicePanelMessage
type H = Hazel.H<VoicePanelMessage>

const actions: CallActions<VoicePanelMessage> = {
	mute: M.PressedMute(),
	deafen: M.PressedDeafen(),
	leave: M.PressedLeave(),
}

/** The connection, under its button: one word for how it is, then its numbers. */
const connectionPopover = (h: H, call: Call, isOpen: boolean) =>
	h.popover
		.key("stats")
		.open(isOpen)
		.anchor(
			h.button
				.key("connection")
				.label("Connection")
				.icon("chart")
				.iconOnly()
				.selected(isOpen)
				.variant("ghost")
				.size("small")
				.on("press", M.PressedConnection({ session: call.session })),
		)
		.on("dismiss", M.DismissedStats())
		.children(
			h.frame.surface("overlay").children(
				h.stack
					.key("heading")
					.axis("horizontal")
					.density("compact")
					.align("center")
					.children(
						h.text.key("title").role("title").children("Connection"),
						h.spacer,
						// Nothing is measured before the call has connected.
						call.phase === "Connected"
							? verdict(h, call.stats)
							: h.text.key("verdict").role("label").tone("muted").children(statusLabel(call)),
					),
				...statsRows(h, call),
			),
		)

/**
 * The call's state over where it is, behind its signal: a row that takes what room the buttons
 * leave (a long channel name gives way) and leads to the call's channel.
 */
const where = (h: H, call: Call) => {
	const signal = signalOf(call)
	return (
		h.item
			.key("where")
			// The rating in words too: its bars and colour say nothing to a screen reader.
			.title(
				call.phase === "Connected" && !call.isAudioBlocked && call.quality !== "unknown"
					? `${statusLabel(call)} · ${signal.label}`
					: statusLabel(call),
			)
			// Blocked sound is the one thing here that needs the user: it takes the place's line.
			.subtitle(soundHint(call) ?? call.name)
			.emphasized()
			.href(call.href)
			.leading(h.icon.name(signal.name).tint(signal.tint))
	)
}

/** To the call's full view; while that is open (beside the sidebar), the way back from it. */
const stageButton = (h: H, size: "small" | "regular", isOpen: boolean) =>
	h.button
		.key("stage")
		.label(isOpen ? "Back to chat" : "Open call")
		.icon(isOpen ? "minimize" : "maximize")
		.iconOnly()
		.variant("ghost")
		.size(size)
		.on("press", M.PressedStage({ open: !isOpen }))

/**
 * A push-to-talk mic's state, on a line of its own over the buttons (they leave it no room beside
 * them): the key to hold, quietly, or that it is held.
 */
const talkLine = (h: H, talk: Talk) =>
	h.text
		.key("talk")
		.role("caption")
		.tone(talk.isTalking ? "success" : "muted")
		.strong(talk.isTalking)
		.dot(talk.isTalking)
		.truncate()
		.children(talk.label)

/** You in the call: the ring is your own voice reaching the others. */
const selfAvatar = (h: H, call: Call) => {
	const self = call.peers.find((peer) => peer.isSelf)
	return h.avatar
		.key("self")
		.name(self?.name ?? "You")
		.src(self?.avatarUrl ?? undefined)
		.size("xsmall")
		.placeholder(self === undefined)
		.speaking(self?.isSpeaking === true)
}

/**
 * For the element a host wraps the panel or bar in: with no call the component draws an empty stack,
 * and this hides the wrapper (its padding, its border) until there is one.
 */
export const VOICE_SLOT_EMPTY = "has-[>[data-hz=stack]:empty]:hidden"

const VoicePanelProps = Schema.Struct({ layout: Schema.Literals(["panel", "bar"]) })

export const VoicePanel = Hazel.component({
	name: "VoicePanel",
	props: VoicePanelProps,
	// Each popover is open for one call (its session): when that call ends, it is closed for the next.
	model: Schema.Struct({
		statsFor: Schema.NullOr(Schema.Finite),
		devicesFor: Schema.NullOr(Schema.Finite),
	}),
	message: VoicePanelMessage,
	// The connection is read only while this panel shows its numbers.
	reads: { voice: { owner: VoiceCall, report: (model) => ({ statsFor: model.statsFor }) } },
	restore: false,
}).make({
	init: () => ({ statsFor: null, devicesFor: null }),
	update: ($, message) =>
		VoicePanelMessage.match(message, {
			PressedConnection: ({ session }) =>
				$.evolve({ statsFor: (open) => (open === session ? null : session) }),
			DismissedStats: () => $.evolve({ statsFor: () => null }),
			PressedDevices: ({ session }) =>
				$.evolve({ devicesFor: (open) => (open === session ? null : session) }),
			DismissedDevices: () => $.evolve({ devicesFor: () => null }),
			PressedStage: ({ open }) =>
				$.send(VoiceCall, open ? VoiceCallMessage.OpenedStage() : VoiceCallMessage.ClosedStage()),
			PressedMute: () => $.send(VoiceCall, VoiceCallMessage.PressedMute()),
			PressedDeafen: () => $.send(VoiceCall, VoiceCallMessage.PressedDeafen()),
			// The call ends, and with it whatever this panel had open.
			PressedLeave: () =>
				$.set({ statsFor: null, devicesFor: null }).send(VoiceCall, VoiceCallMessage.PressedLeave()),
			ChangedSetting: ({ setting }) => $.send(VoiceCall, settingMessage(setting)),
		}),
	view: (h, model) => {
		const voice = h.reads.voice
		const call = voice.call
		if (call === null) return h.stack
		// Nothing is held before the call has connected: the key is not listened for.
		const talk = call.phase === "Connected" ? talkOf(voice) : null
		const buttons = {
			call,
			isMuted: voice.isMuted,
			isDeafened: voice.isDeafened,
			on: actions,
			talk,
		}
		if (h.props.layout === "bar") {
			// Drawn while the full view is open too, though the view covers it (the shell keeps it out
			// of sight and reach meanwhile): its button is where the focus goes back to when the
			// view closes, if it was opened from here.
			// One row a thumb can use: where the call is, the mic, hanging up, and the way to the rest.
			// No avatar here: three thumb-sized buttons leave the status just enough room to be read.
			const touch = { ...buttons, size: "regular" as const }
			const [mute] = toggleButtons(h, touch)
			return h.frame.surface("inset").children(
				h.stack
					.axis("horizontal")
					.density("compact")
					.align("center")
					.children(
						where(h, call),
						mute,
						stageButton(h, "regular", voice.isStageOpen),
						leaveButton(h, touch, "quiet"),
					),
			)
		}
		const pointer = { ...buttons, size: "small" as const }
		return h.frame.surface("inset").children(
			h.stack
				.key("status")
				.axis("horizontal")
				.density("compact")
				.align("center")
				.children(where(h, call), stageButton(h, "small", voice.isStageOpen)),
			talk === null ? null : talkLine(h, talk),
			h.stack
				.key("controls")
				.axis("horizontal")
				.density("tight")
				.align("center")
				.children(
					selfAvatar(h, call),
					h.spacer,
					...toggleButtons(h, pointer),
					devicesPopover(h, {
						isOpen: model.devicesFor === call.session,
						voice,
						size: "small",
						onPress: M.PressedDevices({ session: call.session }),
						onDismiss: M.DismissedDevices(),
						onChange: (setting) => M.ChangedSetting({ setting }),
					}),
					connectionPopover(h, call, model.statsFor === call.session),
					leaveButton(h, pointer, "quiet"),
				),
		)
	},
})
