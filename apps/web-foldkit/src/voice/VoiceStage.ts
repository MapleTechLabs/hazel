// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call view: a tile per person in the call, opened from the panel, a phone's bar, or by joining
 * from the header again. A tile shows who it is, a ring while they talk, and whether their mic or
 * their sound is off. Another person's tile also sets how loud they play here (0 to 200%) or
 * silences them, from its button or a right click; nobody else hears a difference.
 *
 * Under the tiles is the connection in one line, read while the view is open, so the two providers
 * can be told apart at a glance; the panel's popover has every number.
 */
import { UiSchema } from "@effect/ui"
import type { Content } from "@hazel/ui/vocabulary/index"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import {
	type CallActions,
	devicesPopover,
	leaveButton,
	statsLine,
	statusLabel,
	switchButton,
	toggleButtons,
	volumePercent,
} from "./parts"
import { MAX_PEER_VOLUME, type VoicePeer } from "./protocol"
import { type PeerSetting, PROVIDER_LABEL, settingOf, VoiceCall, VoiceCallMessage } from "./VoiceCall"

export const VoiceStageMessage = UiSchema.TaggedEnum({
	Dismissed: {},
	PressedVolume: { session: Schema.Finite, peerId: Schema.String },
	DismissedVolume: {},
	ChangedVolume: { peerId: Schema.String, percent: Schema.Finite },
	ToggledPeerMute: { peerId: Schema.String },
	SelectedPeerEntry: { peerId: Schema.String, id: Schema.String },
	PressedDevices: { session: Schema.Finite },
	DismissedDevices: {},
	PickedInput: { deviceId: Schema.NullOr(Schema.String) },
	PickedOutput: { deviceId: Schema.NullOr(Schema.String) },
	PressedMute: {},
	PressedDeafen: {},
	PressedLeave: {},
	PressedSwitchProvider: {},
})
export type VoiceStageMessage = typeof VoiceStageMessage.Type

const M = VoiceStageMessage
type H = Hazel.H<VoiceStageMessage>

const actions: CallActions<VoiceStageMessage> = {
	mute: M.PressedMute(),
	deafen: M.PressedDeafen(),
	leave: M.PressedLeave(),
	switchProvider: M.PressedSwitchProvider(),
}

/** The volumes a right click offers, in percent; the slider has every step between. */
const VOLUME_PRESETS = [50, 100, 150, 200] as const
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
		entries: VOLUME_PRESETS.map((percent) => ({ id: presetEntry(percent), label: `${percent}%` })),
	},
]

/** Two roomy columns up to four people (2 by 2), three narrower ones from five (3 by 3 holds eight). */
const columnsOf = (count: number): "2" | "3" => (count <= 4 ? "2" : "3")

/** A peer's own state: the mic, and the headphones when their sound is off too. */
const marks = (h: H, peer: VoicePeer) => [
	h.icon
		.key("mic")
		.name(peer.isMuted ? "microphone-off" : "microphone")
		.tint(peer.isSpeaking ? "green" : "muted"),
	peer.isDeafened ? h.icon.key("deafened").name("headphones-off").tint("muted") : null,
]

const stateLabel = (peer: VoicePeer, setting: PeerSetting) =>
	peer.isDeafened
		? "Deafened"
		: peer.isMuted
			? "Muted"
			: setting.isMuted
				? "Muted for you"
				: peer.isSpeaking
					? "Speaking"
					: "Listening"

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
				.size("xsmall")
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
	/** Your own tile's button: the devices you talk and listen through. */
	readonly devices: {
		readonly isOpen: boolean
		readonly inputId: string | null
		readonly outputId: string | null
	}
}

/**
 * One of a tile's rows. Between two spacers its content is centred, and a text in it gives way
 * (truncates) before it would leave the tile.
 */
const row = (h: H, key: string) => h.stack.key(key).axis("horizontal").density("tight").align("center")

const tile = (h: H, { session, isNarrow, peer, setting, isVolumeOpen, devices }: TileInput) => {
	const state = stateLabel(peer, setting)
	// Where the word is not drawn, the tile's button says it, so the state is never colour alone:
	// your own tile's too, or a screen reader could not tell that you are heard.
	const said = isNarrow ? ` (${state.toLowerCase()})` : ""
	const volumeLabel = `Volume for ${peer.name}${said}`
	const body = h.frame.surface("tile").children(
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
				h.text.key("name").role("label").strong().truncate().children(peer.name),
				peer.isSelf ? h.text.key("you").role("label").tone("muted").children("(you)") : null,
				h.spacer,
			),
			// One row for every tile, ending in one small button, so a tile is the same height
			// whoever it shows: how loud this person plays here, or on your own the devices you use.
			row(h, "state").children(
				h.spacer,
				...marks(h, peer),
				isNarrow
					? null
					: h.text.key("label").role("caption").tone("muted").truncate().children(state),
				peer.isSelf
					? devicesPopover(h, {
							...devices,
							label: `Audio devices${said}`,
							size: "xsmall",
							onPress: M.PressedDevices({ session }),
							onDismiss: M.DismissedDevices(),
							onPickInput: (deviceId) => M.PickedInput({ deviceId }),
							onPickOutput: (deviceId) => M.PickedOutput({ deviceId }),
						})
					: volumePopover(h, session, peer, setting, isVolumeOpen, volumeLabel),
				h.spacer,
			),
		),
	)
	// Your own tile has no volume to set: how loud you are is the others' to choose.
	return peer.isSelf
		? h.stack.key(peer.id).children(body)
		: h.contextMenu
				.key(peer.id)
				.entries(peerMenu(setting))
				.on("select", ({ id }) => M.SelectedPeerEntry({ peerId: peer.id, id }))
				.children(body)
}

/** Nothing open over the tiles. */
const CLOSED = { volumeFor: null, devicesFor: null }

export const VoiceStage = Hazel.component({
	name: "VoiceStage",
	// The view is mounted once and outlives every call, so each popover is open for one call (its
	// session): a call the provider ended leaves nothing open on the next, and no mic metered.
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
			PickedInput: ({ deviceId }) => $.send(VoiceCall, VoiceCallMessage.PickedInput({ deviceId })),
			PickedOutput: ({ deviceId }) => $.send(VoiceCall, VoiceCallMessage.PickedOutput({ deviceId })),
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
			PressedSwitchProvider: () => $.send(VoiceCall, VoiceCallMessage.PressedSwitchProvider()),
		}),
	view: (h, model) => {
		const voice = h.reads.voice
		const call = voice.call
		if (call === null) return h.stack
		const buttons = {
			call,
			isMuted: voice.isMuted,
			isDeafened: voice.isDeafened,
			size: "regular" as const,
			on: actions,
		}
		const devices = {
			isOpen: model.devicesFor === call.session,
			inputId: voice.inputId,
			outputId: voice.outputId,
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
				devices,
			}),
		)
		return h.dialog
			.open(voice.isStageOpen)
			.title(call.name)
			.description(`${statusLabel(call)} · ${PROVIDER_LABEL[call.provider]}`)
			.size("large")
			.on("dismiss", M.Dismissed())
			.children(
				call.peers.length === 0
					? h.progress.key("joining").style("spinner").indeterminate().label(statusLabel(call))
					: h.grid
							.key("tiles")
							.columns(columns)
							.compact("2")
							.density("cozy")
							.children(...tiles),
				h.text.key("stats").role("caption").tone("muted").numeric().children(statsLine(call.stats)),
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
						switchButton(h, buttons),
						leaveButton(h, buttons),
						h.spacer,
					),
			)
	},
})
