// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call view: a tile per person in the call, opened from the panel, a phone's bar, or the
 * channel header's "In call". A tile shows who it is, a ring while they talk, and whether their mic
 * or their sound is off. Another person's tile also sets how loud they play here (0 to 100%) or
 * silences them, from its button or a right click; nobody else hears a difference. Alone, your tile
 * is centred over a line on how the others get in.
 *
 * Under the tiles is the connection in one line (a word for how it is, then its numbers), read
 * while the view is open; the panel's popover has every number. The call's buttons close the view;
 * the mic has the focus when it opens.
 */
import { UiSchema } from "@effect/ui"
import type { Content } from "@hazel/ui/vocabulary/index"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import {
	type CallActions,
	devicesPopover,
	leaveButton,
	soundHint,
	statsLine,
	statusLabel,
	type Talk,
	talkOf,
	toggleButtons,
	verdict,
	volumePercent,
} from "./parts"
import { MAX_PEER_VOLUME, type VoicePeer } from "./protocol"
import {
	AudioSetting,
	type PeerSetting,
	settingMessage,
	settingOf,
	VoiceCall,
	VoiceCallMessage,
} from "./VoiceCall"

export const VoiceStageMessage = UiSchema.TaggedEnum({
	Dismissed: {},
	PressedVolume: { session: Schema.Finite, peerId: Schema.String },
	DismissedVolume: {},
	ChangedVolume: { peerId: Schema.String, percent: Schema.Finite },
	ToggledPeerMute: { peerId: Schema.String },
	SelectedPeerEntry: { peerId: Schema.String, id: Schema.String },
	PressedDevices: { session: Schema.Finite },
	DismissedDevices: {},
	ChangedSetting: { setting: AudioSetting },
	PressedMute: {},
	PressedDeafen: {},
	PressedLeave: {},
})
export type VoiceStageMessage = typeof VoiceStageMessage.Type

const M = VoiceStageMessage
type H = Hazel.H<VoiceStageMessage>

const actions: CallActions<VoiceStageMessage> = {
	mute: M.PressedMute(),
	deafen: M.PressedDeafen(),
	leave: M.PressedLeave(),
}

/** The volumes a right click offers, in percent; the slider has every step between. */
const VOLUME_PRESETS = [25, 50, 75, 100] as const
const VOLUME_STEP = 5
const MAX_PERCENT = MAX_PEER_VOLUME * 100

const MUTE_ENTRY = "mute"
const presetEntry = (percent: number) => `volume:${percent}`
const presetOf = (id: string): number | null => {
	const percent = Number(id.startsWith("volume:") ? id.slice("volume:".length) : Number.NaN)
	return Number.isFinite(percent) ? percent : null
}

const peerMenu = (setting: PeerSetting): Content.MenuGroups => [
	{
		entries: [
			{
				id: MUTE_ENTRY,
				label: setting.isMuted ? "Unmute for me" : "Mute for me",
				icon: setting.isMuted ? "volume" : "volume-mute",
			},
		],
	},
	{
		title: "Volume",
		entries: VOLUME_PRESETS.map((percent) => ({
			id: presetEntry(percent),
			label: `${percent}%`,
			checked: !setting.isMuted && volumePercent(setting.volume) === percent,
		})),
	},
]

/**
 * The tiles' columns: two people side by side, three in one row, four as 2 by 2, and three columns
 * from five on (3 by 3 holds eight). Alone there is no grid (`alone`).
 */
const columnsOf = (count: number): "2" | "3" => (count === 3 || count > 4 ? "3" : "2")

/**
 * A peer's own state: the mic, and the headphones when their sound is off too. Your own push-to-talk
 * mic (`talk`) is closed until the key is held, and green while it is.
 */
const marks = (h: H, peer: VoicePeer, setting: PeerSetting, talk: Talk | null) => [
	h.icon
		.key("mic")
		.name(peer.isMuted || talk?.isTalking === false ? "microphone-off" : "microphone")
		.tint(peer.isSpeaking || talk?.isTalking === true ? "green" : "muted"),
	peer.isDeafened ? h.icon.key("deafened").name("headphones-off").tint("muted") : null,
	// Silenced here only: they talk, you do not hear it.
	!peer.isSelf && setting.isMuted ? h.icon.key("silenced").name("volume-mute").tint("muted") : null,
]

/** What they did themselves (deafened, muted), then whether you silenced them: both when both hold. */
const stateLabel = (peer: VoicePeer, setting: PeerSetting, talk: Talk | null) => {
	const own = peer.isDeafened ? "Deafened" : peer.isMuted ? "Muted" : null
	const isSilenced = !peer.isSelf && setting.isMuted
	if (own !== null) return isSilenced ? `${own} · Muted for you` : own
	if (isSilenced) return "Muted for you"
	// Your own push-to-talk mic: the key to hold, or that it is held.
	if (talk !== null) return talk.label
	return peer.isSpeaking ? "Speaking" : "Listening"
}

/** How loud this person plays here, from their tile. */
const volumePopover = (
	h: H,
	session: number,
	peer: VoicePeer,
	setting: PeerSetting,
	isOpen: boolean,
	said: string,
) => {
	const percent = volumePercent(setting.volume)
	return h.popover
		.key("volume")
		.open(isOpen)
		.anchor(
			h.button
				.key("button")
				.label(said)
				.icon("dots")
				.iconOnly()
				.selected(isOpen)
				.variant("ghost")
				// 40pt on a phone, where it is pressed with a thumb.
				.size("small")
				.on("press", M.PressedVolume({ session, peerId: peer.id })),
		)
		.on("dismiss", M.DismissedVolume())
		.children(
			h.frame.surface("overlay").children(
				h.slider
					.key("slider")
					.label(`${peer.name}'s volume`)
					.value(percent)
					.min(0)
					.max(MAX_PERCENT)
					.step(VOLUME_STEP)
					.valueText(`${percent}%`)
					.on("change", ({ value }) => M.ChangedVolume({ peerId: peer.id, percent: value })),
				h.toggle
					.key("mute")
					.label("Mute for me")
					.description("Only you stop hearing them.")
					.checked(setting.isMuted)
					.on("change", () => M.ToggledPeerMute({ peerId: peer.id })),
			),
		)
}

interface TileInput {
	/** The call the tile is drawn for: a popover is open on the call it was opened on, and no other. */
	readonly session: number
	/** Three columns leave no room for the state's word: its marks stand alone. */
	readonly isNarrow: boolean
	readonly peer: VoicePeer
	readonly setting: PeerSetting
	readonly isVolumeOpen: boolean
	/** Your own tile, with a push-to-talk mic. */
	readonly talk: Talk | null
}

/**
 * One of a tile's rows. Between two spacers its content is centred, and a text in it gives way
 * (truncates) before it would leave the tile.
 */
const row = (h: H, key: string) => h.stack.key(key).axis("horizontal").density("tight").align("center")

const tile = (h: H, { session, isNarrow, peer, setting, isVolumeOpen, talk }: TileInput) => {
	// Drawn on every tile, narrow ones too (it truncates), so the state is never colour alone; the
	// volume button keeps one name, for what it does, however the state changes.
	const state = stateLabel(peer, setting, talk)
	// Your own tile is the grid's child itself, so it is as tall as the tiles beside it, which have
	// a button yours does not. Another person's sits in its right-click menu.
	const body = h.frame
		.key(peer.isSelf ? peer.id : "tile")
		.surface("tile")
		.children(
			h.stack.density("compact").children(
				row(h, "avatar").children(
					h.spacer,
					h.avatar
						.key("avatar")
						.name(peer.name)
						.src(peer.avatarUrl ?? undefined)
						.size(isNarrow ? "large" : "xlarge")
						.speaking(peer.isSpeaking),
					h.spacer,
				),
				row(h, "name").children(
					h.spacer,
					// Three columns have no room for your name beside the mark that it is you.
					h.text
						.key("name")
						.role("label")
						.strong()
						.truncate()
						.children(peer.isSelf && isNarrow ? "You" : peer.name),
					peer.isSelf && !isNarrow
						? h.badge.key("you").label("You").style("quiet").size("small")
						: null,
					h.spacer,
				),
				// One row for every tile, so they line up whoever they show: the marks, their word where
				// there is room, and on another person's tile how loud they play here.
				row(h, "state").children(
					h.spacer,
					...marks(h, peer, setting, talk),
					h.text
						.key("label")
						.role("caption")
						.tone(talk?.isTalking === true ? "success" : "muted")
						.strong(talk?.isTalking === true)
						.truncate()
						.children(state),
					peer.isSelf
						? null
						: volumePopover(h, session, peer, setting, isVolumeOpen, `Volume for ${peer.name}`),
					h.spacer,
				),
			),
		)
	// Your own tile has no volume to set: how loud you are is the others' to choose.
	return peer.isSelf
		? body
		: h.contextMenu
				.key(peer.id)
				.entries(peerMenu(setting))
				.on("select", ({ id }) => M.SelectedPeerEntry({ peerId: peer.id, id }))
				.children(body)
}

/** How the others get in, said while nobody else is here (a channel or a DM: it names neither). */
const ALONE_HINT =
	"You're the only one here. Others can join from the phone button at the top of the conversation."

/** Nothing open over the tiles. */
const CLOSED = { volumeFor: null, devicesFor: null }

export const VoiceStage = Hazel.component({
	name: "VoiceStage",
	// The view is mounted once and outlives every call, so each popover is open for one call (its
	// session): a call that ended on its own leaves nothing open on the next, and no mic metered.
	model: Schema.Struct({
		/** The peer whose volume popover is open, on which call. */
		volumeFor: Schema.NullOr(Schema.Struct({ session: Schema.Finite, peerId: Schema.String })),
		/** The call the devices popover is open on. */
		devicesFor: Schema.NullOr(Schema.Finite),
	}),
	message: VoiceStageMessage,
	// The call itself samples while the view is open (`VoiceCall`'s `isStageOpen`).
	reads: { voice: { owner: VoiceCall, report: () => ({ statsFor: null }) } },
	restore: false,
}).make({
	init: () => CLOSED,
	update: ($, message) =>
		VoiceStageMessage.match(message, {
			Dismissed: () => $.set(CLOSED).send(VoiceCall, VoiceCallMessage.ClosedStage()),
			// One popover at a time: opening one closes the other.
			PressedVolume: ({ session, peerId }) => {
				const open = $.model.volumeFor
				const isOpen = open !== null && open.session === session && open.peerId === peerId
				return $.set({ volumeFor: isOpen ? null : { session, peerId }, devicesFor: null })
			},
			PressedDevices: ({ session }) =>
				$.set({ volumeFor: null, devicesFor: $.model.devicesFor === session ? null : session }),
			DismissedDevices: () => $.evolve({ devicesFor: () => null }),
			ChangedSetting: ({ setting }) => $.send(VoiceCall, settingMessage(setting)),
			DismissedVolume: () => $.evolve({ volumeFor: () => null }),
			ChangedVolume: ({ peerId, percent }) =>
				$.send(VoiceCall, VoiceCallMessage.ChangedPeerVolume({ peerId, volume: percent / 100 })),
			ToggledPeerMute: ({ peerId }) => $.send(VoiceCall, VoiceCallMessage.ToggledPeerMute({ peerId })),
			SelectedPeerEntry: ({ peerId, id }) => {
				if (id === MUTE_ENTRY) return $.send(VoiceCall, VoiceCallMessage.ToggledPeerMute({ peerId }))
				const percent = presetOf(id)
				return percent === null
					? $.model
					: $.send(VoiceCall, VoiceCallMessage.ChangedPeerVolume({ peerId, volume: percent / 100 }))
			},
			PressedMute: () => $.send(VoiceCall, VoiceCallMessage.PressedMute()),
			PressedDeafen: () => $.send(VoiceCall, VoiceCallMessage.PressedDeafen()),
			PressedLeave: () => $.set(CLOSED).send(VoiceCall, VoiceCallMessage.PressedLeave()),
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
			size: "regular" as const,
			on: actions,
			autoFocus: true,
			talk,
		}
		const volumeFor = model.volumeFor?.session === call.session ? model.volumeFor.peerId : null
		const columns = columnsOf(call.peers.length)
		const tiles = call.peers.map((peer) =>
			tile(h, {
				session: call.session,
				isNarrow: columns === "3",
				peer,
				setting: settingOf(voice.peerSettings, peer.id),
				isVolumeOpen: volumeFor === peer.id,
				talk: peer.isSelf ? talk : null,
			}),
		)
		const line = statsLine(call.stats)
		return h.dialog
			.open(voice.isStageOpen)
			.title(call.name)
			.description(soundHint(call) ?? statusLabel(call))
			.size("large")
			.on("dismiss", M.Dismissed())
			.children(
				call.peers.length === 0
					? h.progress.key("joining").style("spinner").indeterminate().label(statusLabel(call))
					: call.peers.length === 1
						? // Alone: your tile at its own width in the middle, over how the others get in.
							h.stack
								.key("alone")
								.density("cozy")
								.align("center")
								.children(
									...tiles,
									h.text.key("hint").role("label").tone("muted").children(ALONE_HINT),
								)
						: h.grid
								.key("tiles")
								.columns(columns)
								.compact("2")
								.density("cozy")
								.children(...tiles),
				// The connection in one centred line: a word for how it is, then the numbers behind it.
				call.phase === "Connected"
					? h.stack
							.key("stats")
							.axis("horizontal")
							.density("compact")
							.align("center")
							.children(
								h.spacer,
								verdict(h, call.stats),
								line === ""
									? null
									: h.text
											.key("numbers")
											.role("caption")
											.tone("muted")
											.numeric()
											.truncate()
											.children(line),
								h.spacer,
							)
					: null,
				// The call's buttons in one centred row under the tiles, at a thumb's size on a phone
				// (a dialog's own `actions` stack full width there, which icon buttons should not).
				h.stack
					.key("controls")
					.axis("horizontal")
					.density("compact")
					.align("center")
					.children(
						h.spacer,
						...toggleButtons(h, buttons),
						devicesPopover(h, {
							isOpen: model.devicesFor === call.session,
							voice,
							size: "regular",
							onPress: M.PressedDevices({ session: call.session }),
							onDismiss: M.DismissedDevices(),
							onChange: (setting) => M.ChangedSetting({ setting }),
						}),
						leaveButton(h, buttons),
						h.spacer,
					),
			)
	},
})
