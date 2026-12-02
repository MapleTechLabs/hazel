// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call in full (`docs/voice-call-view.md`): a surface over the page, beside the sidebar, opened
 * from the sidebar's call row, the panel, a phone's bar, or the channel header's "In call". It is
 * not a route: the page under it stays as it was, and going anywhere (a channel in the sidebar, the
 * minimise button, Escape) puts the call back in the sidebar's panel.
 *
 * A tile per person: their camera when it is on (their own mirrored), else their avatar; a ring
 * while they talk, marks for a mic or sound that is off. A screen someone shares is a tile of its
 * own beside theirs. With nothing shared the tiles are a gallery, all one size; a shared screen is
 * shown large over a strip of everyone else (a spotlight). Any tile can be pinned to be the large
 * one, and the header switches between the two by name (`stage-layout.ts` decides, as data).
 *
 * Another person's tile also sets how loud they play here (0 to 200%) or silences them, from its
 * button or a right click (a menu under their name: a volume slider, "Mute for me", "Reset volume", and
 * the pin); nobody else hears a difference. A right click on your own tile or a
 * screen offers its pin. Under the tiles are the call's buttons: mic, deafen, camera, share a screen,
 * audio settings, leave.
 *
 * The header's "Chat" opens the call's chat (its card's thread, "Call chat") in a panel beside the
 * tiles, the call still in view; on a phone the panel is a sheet over it. There the chat starts at
 * its first message (the call's card is not repeated beside the call) and its bar only closes it.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { Navigator } from "@hazel/shared-screens/app/navigator"
import { ChannelId, UserId } from "@hazel/schema"
import type { Content } from "@hazel/ui/vocabulary/index"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Effect, Layer, Match, Option, Queue, Schema, Stream } from "effect"
import { windowFocus } from "../platform/presence/activity"
import { CallChat, createCallChat, openCallChannel, resolveCallChat } from "./call-chat"
import { VoiceEngine } from "./engine"
import {
	type CallActions,
	devicesPopover,
	leaveButton,
	signalOf,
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
	arrange,
	chooseLayout,
	NO_CHOICE,
	type StageChoice,
	type StageLayout,
	type StageTile,
	sharesKey,
	tilesOf,
	togglePin,
} from "./stage-layout"
import { CallVideo } from "./video-extension"
import {
	AudioSetting,
	type Call,
	type PeerSetting,
	selfOf,
	settingMessage,
	settingOf,
	VoiceCall,
	VoiceCallMessage,
} from "./VoiceCall"

const Layout = Schema.Literals(["gallery", "spotlight"])
const decodeUserId = Schema.decodeUnknownOption(UserId)

export const VoiceStageMessage = UiSchema.TaggedEnum({
	/** Back to the page: the minimise button, Escape, or the app going somewhere else. */
	Dismissed: {},
	/** The header's "Chat": the call's chat beside the call, or closed again when it is open. */
	PressedChat: { session: Schema.Finite, channelId: ChannelId, href: Schema.String, userId: UserId },
	/** The call's chat, found; `exists` false while its thread is still to be made. */
	ResolvedChat: { session: Schema.Finite, chat: CallChat, exists: Schema.Boolean, userId: UserId },
	/** The call has no chat of its own: its channel opened instead, so the view stepped aside. */
	OpenedCallChannel: {},
	CreatedChat: { session: Schema.Finite },
	FailedCreateChat: { session: Schema.Finite },
	/** The chat panel's close, or its sheet swiped away on a phone. */
	ClosedChat: {},
	ResizedChat: { width: Schema.Finite },
	ChangedWindowFocus: { isFocused: Schema.Boolean },
	PressedVolume: { session: Schema.Finite, peerId: Schema.String },
	DismissedVolume: {},
	ChangedVolume: { peerId: Schema.String, percent: Schema.Finite },
	ToggledPeerMute: { peerId: Schema.String },
	/** A pick in a tile's right-click menu; `peerId` is whose tile (or screen) it is. */
	SelectedTileEntry: {
		session: Schema.Finite,
		tileId: Schema.String,
		peerId: Schema.String,
		id: Schema.String,
	},
	PressedDevices: { session: Schema.Finite },
	DismissedDevices: {},
	ChangedSetting: { setting: AudioSetting },
	PressedMute: {},
	PressedDeafen: {},
	PressedCamera: {},
	PressedScreenShare: {},
	PressedLeave: {},
	/** A tile's pin, or a strip's tile pressed: show it large, or stop when it is the pinned one. */
	PressedPin: { session: Schema.Finite, tileId: Schema.String },
	/** The header's switch, with the screens shared when it was pressed (`stage-layout.ts`). */
	PickedLayout: { session: Schema.Finite, layout: Layout, shares: Schema.String },
	LearnedScreenShare: { canShare: Schema.Boolean },
})
export type VoiceStageMessage = typeof VoiceStageMessage.Type

const M = VoiceStageMessage
type H = Hazel.H<VoiceStageMessage>

const actions: CallActions<VoiceStageMessage> = {
	mute: M.PressedMute(),
	deafen: M.PressedDeafen(),
	leave: M.PressedLeave(),
}

/** The volume slider's step, in percent, in a tile's popover and its right-click menu. */
const VOLUME_STEP = 5
const MAX_PERCENT = MAX_PEER_VOLUME * 100
/** How loud someone plays until the user changes it. */
const DEFAULT_PERCENT = 100

const VOLUME_ENTRY = "volume"
const MUTE_ENTRY = "mute"
const RESET_ENTRY = "reset-volume"
const PIN_ENTRY = "pin"

const pinEntry = (isPinned: boolean): Content.MenuEntry => ({
	id: PIN_ENTRY,
	label: isPinned ? "Unpin" : "Pin",
	icon: isPinned ? "unpin" : "pin",
})

/**
 * Another person's right-click menu: who it is (and their state), how loud they play here, silencing
 * them, and the pin. The slider keeps the volume while they are muted for you, so unmuting brings it back.
 */
const peerMenu = (name: string, setting: PeerSetting, isPinned: boolean): Content.MenuGroups => {
	const percent = volumePercent(setting.volume)
	return [
		{
			// A quiet title: their state is on the tile, and would flicker here while they talk.
			title: name,
			entries: [
				{
					id: VOLUME_ENTRY,
					label: `${name}'s volume`,
					icon: setting.isMuted ? "volume-mute" : "volume",
					range: {
						value: percent,
						min: 0,
						max: MAX_PERCENT,
						step: VOLUME_STEP,
						valueText: `${percent}%`,
					},
				},
				{ id: MUTE_ENTRY, label: "Mute for me", icon: "headphones-off", checked: setting.isMuted },
				// Always there, so the menu keeps its shape while the slider moves (an open menu is
				// patched in place only while its entries stay the same); off at the default.
				{
					id: RESET_ENTRY,
					label: "Reset volume",
					icon: "refresh",
					disabled: percent === DEFAULT_PERCENT,
				},
			],
		},
		{ entries: [pinEntry(isPinned)] },
	]
}

/**
 * What is off, as marks in the tile's corner: the mic (a push-to-talk mic waiting for its key
 * counts), their sound, and their sound here only. A person with nothing off has no marks.
 */
const marks = (h: H, peer: VoicePeer, setting: PeerSetting, talk: Talk | null) => [
	peer.isMuted || talk?.isTalking === false ? h.icon.key("mic").name("microphone-off") : null,
	peer.isDeafened ? h.icon.key("deafened").name("headphones-off") : null,
	// Silenced here only: they talk, you do not hear it.
	!peer.isSelf && setting.isMuted ? h.icon.key("silenced").name("volume-mute") : null,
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

/** A tile's name: the person, or whose screen it is. */
export const tileLabel = ({ kind, peer }: StageTile): string =>
	kind === "screen"
		? peer.isSelf
			? "Your screen"
			: `${peer.name}'s screen`
		: peer.isSelf
			? `${peer.name} (you)`
			: peer.name

/** How loud this person plays here, from their tile. */
const volumePopover = (h: H, session: number, peer: VoicePeer, setting: PeerSetting, isOpen: boolean) => {
	const percent = volumePercent(setting.volume)
	return h.popover
		.key("volume")
		.open(isOpen)
		.anchor(
			h.button
				.key("button")
				.label(`Volume for ${peer.name}`)
				.icon("dots")
				.iconOnly()
				.selected(isOpen)
				.variant("ghost")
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
	readonly tile: StageTile
	/** `large`: the spotlight's one tile; `grid`: a gallery's; `strip`: small, under a spotlight. */
	readonly place: "large" | "grid" | "strip"
	/** The user pinned this tile. */
	readonly isPinned: boolean
	readonly setting: PeerSetting
	readonly isVolumeOpen: boolean
	/** Your own tile, with a push-to-talk mic. */
	readonly talk: Talk | null
}

const tileView = (h: H, { session, tile, place, isPinned, setting, isVolumeOpen, talk }: TileInput) => {
	const { peer, kind, track } = tile
	const label = tileLabel(tile)
	const isPerson = kind === "person"
	const pin = M.PressedPin({ session, tileId: tile.id })
	const media =
		track === null
			? []
			: [
					h
						.extension(CallVideo, {
							track,
							// A screen is never cropped, nor is whatever is shown large; a camera in a
							// grid fills its tile.
							fit: isPerson && place !== "large" ? "cover" : "contain",
							// Your own camera is a mirror; your screen is not.
							mirrored: isPerson && peer.isSelf,
							label: isPerson ? `${peer.name}'s camera` : label,
						})
						.key(track),
				]
	const base = h.callTile
		.key(tile.id)
		.label(label)
		.kind(kind)
		.video(track !== null)
		.media(...media)
	const drawn = isPerson
		? base
				.detail(stateLabel(peer, setting, talk))
				.speaking(peer.isSpeaking || talk?.isTalking === true)
				.marks(...marks(h, peer, setting, talk))
				.children(
					h.avatar
						.key("avatar")
						.name(peer.name)
						.src(peer.avatarUrl ?? undefined)
						// A strip's tile has room for a small face over its name.
						.size(place === "strip" ? "small" : "xlarge"),
				)
		: base
	// A strip's tile is one button: pressed, it is the one shown large. A larger tile has room for
	// its own: the pin, and how loud another person plays here.
	const whole =
		place === "strip"
			? drawn.on("press", pin)
			: drawn.actions(
					h.button
						.key("pin")
						.label(isPinned ? `Unpin ${label}` : `Pin ${label}`)
						.icon(isPinned ? "unpin" : "pin")
						.iconOnly()
						.toggle()
						.selected(isPinned)
						.variant("ghost")
						.size("small")
						.on("press", pin),
					isPerson && !peer.isSelf ? volumePopover(h, session, peer, setting, isVolumeOpen) : null,
				)
	// Every tile has a right click. Your own tile and a screen offer only the pin: how loud you are is
	// the others' to choose, and a screen's sound plays at its sharer's volume.
	return h.contextMenu
		.key(tile.id)
		.entries(
			isPerson && !peer.isSelf
				? peerMenu(peer.name, setting, isPinned)
				: [{ title: label, entries: [pinEntry(isPinned)] }],
		)
		.on("select", ({ id }) => M.SelectedTileEntry({ session, tileId: tile.id, peerId: peer.id, id }))
		.on("change", ({ value }) => M.ChangedVolume({ peerId: peer.id, percent: value }))
		.children(whole)
}

/** How the others get in, said while nobody else is here (a channel or a DM: it names neither). */
const ALONE_HINT =
	"You're the only one here. Others can join from the phone button at the top of the conversation."

const peopleLabel = (count: number) => (count === 1 ? "1 person" : `${count} people`)

/**
 * Where the call is and how it is doing: the signal, the channel over the connection in a line (a
 * word for how it is, then its numbers on a wide screen), and the view's own two buttons.
 */
const header = (
	h: H,
	call: Call,
	layout: StageLayout,
	tiles: ReadonlyArray<StageTile>,
	isChatOpen: boolean,
) => {
	const signal = signalOf(call)
	const line = statsLine(call.stats)
	const hint = soundHint(call)
	const other: StageLayout = layout === "gallery" ? "spotlight" : "gallery"
	// Your LiveKit identity is your user id (`voice.join`); none before you are in the call.
	const selfId = Option.getOrNull(Option.flatMap(Option.fromNullishOr(selfOf(call)?.id), decodeUserId))
	return h.stack
		.key("header")
		.axis("horizontal")
		.density("compact")
		.align("center")
		.children(
			h.icon.key("signal").name(signal.name).tint(signal.tint),
			h.stack
				.key("where")
				.density("none")
				.children(
					h.text.key("name").role("label").strong().truncate().children(call.name),
					h.stack
						.key("status")
						.axis("horizontal")
						.density("compact")
						.align("center")
						.children(
							// Blocked sound is the one thing here that needs the user: it leads the line.
							hint !== null
								? h.text.key("hint").role("caption").tone("warning").truncate().children(hint)
								: call.phase === "Connected"
									? verdict(h, call.stats)
									: h.text
											.key("phase")
											.role("caption")
											.tone("muted")
											.children(statusLabel(call)),
							call.phase === "Connected"
								? h.text
										.key("people")
										.role("caption")
										.tone("muted")
										.numeric()
										.children(peopleLabel(call.peers.length))
								: null,
							call.phase === "Connected" && line !== ""
								? h.text
										.key("numbers")
										.role("caption")
										.tone("muted")
										.numeric()
										.truncate()
										.regularOnly()
										.children(line)
								: null,
						),
				),
			h.spacer,
			// One tile is the same picture either way. Both buttons are a thumb's size on a phone.
			tiles.length > 1
				? h.button
						.key("layout")
						.label(other === "gallery" ? "Show as gallery" : "Show as spotlight")
						.icon(other === "gallery" ? "grid" : "spotlight")
						.iconOnly()
						.variant("ghost")
						.size("regular")
						.on(
							"press",
							M.PickedLayout({
								session: call.session,
								layout: other,
								shares: sharesKey(tiles),
							}),
						)
				: null,
			// The call's chat: its card's thread (`call-chat.ts`), once you are in it.
			selfId === null
				? null
				: h.button
						.key("chat")
						.label(isChatOpen ? "Close the call's chat" : "Open the call's chat")
						.icon("messages")
						.iconOnly()
						.toggle()
						.selected(isChatOpen)
						.variant("ghost")
						.size("regular")
						.on(
							"press",
							M.PressedChat({
								session: call.session,
								channelId: call.channelId,
								href: call.href,
								userId: selfId,
							}),
						),
			h.button
				.key("minimize")
				.label("Back to chat")
				.icon("minimize")
				.iconOnly()
				.variant("ghost")
				.size("regular")
				.on("press", M.Dismissed()),
		)
}

/**
 * Escape, where nothing else took it: an open popover or menu closes itself first (and consumes
 * the key), and a field keeps Escape for itself.
 */
const escapes: Stream.Stream<void> = Stream.callback<void>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const onKey = (event: KeyboardEvent) => {
				if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
				const target = event.target
				if (
					target instanceof HTMLElement &&
					(target.isContentEditable ||
						target.matches("input, textarea, select") ||
						// The chat beside the call: its own keys, and its sheet's on a phone.
						target.closest(`[data-hz-key=${CALL_CHAT_KEY}]`) !== null)
				)
					return
				Queue.offerUnsafe(queue, undefined)
			}
			window.addEventListener("keydown", onKey)
			return () => window.removeEventListener("keydown", onKey)
		}),
		(stop) => Effect.sync(stop),
	),
)

/**
 * A link pressed outside the view (a channel in the sidebar, the one under the view included): the
 * user is going to a page, so the view steps aside even when the page is the one already there,
 * which changes no route. Plain presses only: a modified one opens elsewhere and leaves the call
 * where it is.
 */
const linkPresses: Stream.Stream<void> = Stream.callback<void>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const onClick = (event: MouseEvent) => {
				if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
					return
				const target = event.target
				if (!(target instanceof Element)) return
				const link = target.closest("a[href]")
				if (link === null || link.closest(`[data-slot=${VOICE_STAGE_SLOT}]`) !== null) return
				Queue.offerUnsafe(queue, undefined)
			}
			// Capture: a link's own handler (the app's navigation) may stop the click.
			window.addEventListener("click", onClick, { capture: true })
			return () => window.removeEventListener("click", onClick, { capture: true })
		}),
		(stop) => Effect.sync(stop),
	),
)

/** What the shell names the element it wraps the view in (`root/app.ts`); the rules below say it. */
export const VOICE_STAGE_SLOT = "voice-stage"
/** The chat panel's key (its `thread-panel` screen is inside it). */
const CALL_CHAT_KEY = "call-chat"
/**
 * For the main column the view is drawn over, on a wide screen: while the view is drawn, the page
 * beside it is out of reach as well as out of sight (not a Tab stop, not read out). `invisible`,
 * not removed: the page keeps its scroll and its draft. Whole literals: Tailwind reads the source.
 */
export const PAGE_UNDER_VOICE_STAGE =
	"[&:has(>[data-slot=voice-stage]_[data-hz=callStage])>:not([data-slot=voice-stage])]:invisible"
/**
 * For a phone's shell, where the view is the whole screen: the shell's first child (its column: the
 * bars and the page) is out of reach meanwhile; what is over the view (toasts, a sheet) is not.
 */
export const SHELL_UNDER_VOICE_STAGE =
	"[&:has(>[data-slot=voice-stage]_[data-hz=callStage])>:first-child]:invisible"
// HAZEL-GAP(p4-channel-column): as the channel page's frame (`native-pages.ts` `CHANNEL_FRAME`), no
// primitive fills a column: the split fills the slot, the tiles take what the chat leaves, and the
// chat's list sits over its composer. Whole literals: Tailwind reads the source.
/** For the element the shell wraps the view in: the call and its chat side by side. */
export const CALL_CHAT_FRAME = [
	"[&>[data-hz=splitView]]:h-full",
	"[&>[data-hz=splitView]>[data-hz=callStage]]:min-w-0 [&>[data-hz=splitView]>[data-hz=callStage]]:flex-1",
	// The tiles keep room for a gallery's column beside the chat.
	"md:[&>[data-hz=splitView]>[data-hz-slot=detail]]:shrink-0! md:[&>[data-hz=splitView]>[data-hz-slot=detail]]:max-w-[calc(100%-360px)]! [&>[data-hz=splitView]>[data-hz-slot=detail]]:bg-bg",
	"[&_[data-hz-key=call-chat]]:h-full [&_[data-hz-key=call-chat]]:min-h-0 [&_[data-hz-key=call-chat]>[data-hz]]:min-h-0 [&_[data-hz-key=call-chat]>[data-hz]]:flex-1",
	"[&_[data-hz-key=thread-panel]]:h-full [&_[data-hz-key=thread-panel]]:min-h-0",
	"[&_[data-hz-key=thread-panel]>[data-hz-part=content]]:flex [&_[data-hz-key=thread-panel]>[data-hz-part=content]]:min-h-0 [&_[data-hz-key=thread-panel]>[data-hz-part=content]]:flex-1 [&_[data-hz-key=thread-panel]>[data-hz-part=content]]:flex-col",
	"[&_[data-hz-key=thread-list]]:min-h-0 [&_[data-hz-key=thread-list]]:flex-1 [&_[data-hz-key=thread-list]]:overflow-hidden",
	"[&_[data-hz-key=thread-list]>[data-hz]]:min-h-0 [&_[data-hz-key=thread-list]>[data-hz]]:flex-1",
	"[&_[data-hz-key=thread-composer]]:relative [&_[data-hz-key=thread-composer]]:shrink-0 [&_[data-hz-key=thread-composer]]:px-4! [&_[data-hz-key=thread-composer]]:pt-2.5! [&_[data-hz-key=thread-composer]]:pb-4!",
].join(" ")

/** The chat panel's width until it is dragged, and its limits. */
const CHAT_WIDTH = 360
const CHAT_MIN = 300
const CHAT_MAX = 720

/** The chat panel (`call-chat-panel.ts`), loaded with the channel page's chunk. */
const CallChatPanel = Component.lazy("CallChatPanel", () =>
	import("./call-chat-panel").then((module) => module.WebCallChatPanel),
)

/** Nothing open over the tiles. */
const CLOSED = { volumeFor: null, devicesFor: null }
const closing = { volumeFor: () => null, devicesFor: () => null }

const Choice = Schema.Struct({
	pinned: Schema.NullOr(Schema.String),
	layout: Schema.NullOr(Schema.Struct({ name: Layout, shares: Schema.String })),
})

/**
 * Finds the call's chat (`call-chat.ts`); where the call has none, opens its channel instead. A
 * failure opens the channel too: the card is there, and its thread opens from it.
 */
export class ResolveCallChat extends Command.Service<ResolveCallChat>()("hazel/voice/ResolveCallChat", {
	args: { session: Schema.Finite, channelId: ChannelId, href: Schema.String, userId: UserId },
	success: VoiceStageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const navigator = yield* Navigator
			return ({ session, channelId, href, userId }) => {
				const toChannel: Effect.Effect<VoiceStageMessage, never, Navigator> = openCallChannel(
					href,
				).pipe(Effect.as(M.OpenedCallChannel()))
				return resolveCallChat({ channelId, href, userId }).pipe(
					Effect.flatMap((found): Effect.Effect<VoiceStageMessage, never, Navigator> =>
						found === null
							? toChannel
							: Effect.succeed(
									M.ResolvedChat({
										session,
										chat: found.chat,
										exists: found.exists,
										userId,
									}),
								),
					),
					Effect.catchCause((cause) =>
						Effect.logWarning("Opening the call's chat failed", cause).pipe(
							Effect.andThen(toChannel),
						),
					),
					Effect.provideService(ClientData, data),
					Effect.provideService(Navigator, navigator),
				)
			}
		}),
	)
}

/** Makes the call's chat (`call-chat.ts`); the panel's sends wait on it. */
export class CreateCallChat extends Command.Service<CreateCallChat>()("hazel/voice/CreateCallChat", {
	args: { session: Schema.Finite, chat: CallChat, userId: UserId },
	success: VoiceStageMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const data = yield* ClientData
			const rpc = yield* HazelRpc
			return ({ session, chat, userId }) =>
				createCallChat(chat, userId).pipe(
					Effect.as(M.CreatedChat({ session })),
					// The optimistic thread rolls back; the panel closes, and Chat can be pressed again.
					Effect.catchCause((cause) =>
						Effect.logWarning("Creating the call's chat failed", cause).pipe(
							Effect.as(M.FailedCreateChat({ session })),
						),
					),
					Effect.provideService(ClientData, data),
					Effect.provideService(HazelRpc, rpc),
				)
		}),
	)
}

/** The view's own Commands; the root provides the app's data and the Router's navigator to them. */
export const callChatCommandsLayer = Layer.mergeAll(ResolveCallChat.layer, CreateCallChat.layer)

export const VoiceStage = Hazel.component({
	name: "VoiceStage",
	props: Schema.Struct({
		/** Where the app is. The view is over the page, so going anywhere else is leaving the view. */
		routeKey: Schema.String,
		/** The chat's: the app's clock, CDN and link preview worker. */
		nowMs: Schema.Finite,
		cdnUrl: Schema.String,
		linkPreviewUrl: Schema.String,
	}),
	// The view is mounted once and outlives every call, so what it holds is held for one call (its
	// session): a call that ended on its own leaves nothing open, pinned or chosen on the next.
	model: Schema.Struct({
		/** The peer whose volume popover is open, on which call. */
		volumeFor: Schema.NullOr(Schema.Struct({ session: Schema.Finite, peerId: Schema.String })),
		/** The call the devices popover is open on. */
		devicesFor: Schema.NullOr(Schema.Finite),
		/** The pinned tile and the layout asked for, on which call. Kept while the view is minimised. */
		choiceFor: Schema.NullOr(Schema.Struct({ session: Schema.Finite, choice: Choice })),
		/** Whether this browser can capture a screen; false until it has said. */
		canShareScreen: Schema.Boolean,
		/** The call's chat open beside it, on which call; `ready` once its thread exists. */
		chatFor: Schema.NullOr(
			Schema.Struct({ session: Schema.Finite, chat: CallChat, ready: Schema.Boolean, userId: UserId }),
		),
		/** The chat panel's width, once dragged. */
		chatWidth: Schema.NullOr(Schema.Finite),
		/** The window is focused: the chat's replies shown are read. */
		isWindowFocused: Schema.Boolean,
	}),
	message: VoiceStageMessage,
	// The call itself samples while the view is open (`VoiceCall`'s `isStageOpen`).
	reads: { voice: { owner: VoiceCall, report: () => ({ statsFor: null }) } },
	restore: false,
}).make({
	init: () => ({
		...CLOSED,
		choiceFor: null,
		canShareScreen: false,
		chatFor: null,
		chatWidth: null,
		isWindowFocused: true,
	}),
	update: ($, message) => {
		const choiceOf = (session: number): StageChoice =>
			$.model.choiceFor?.session === session ? $.model.choiceFor.choice : NO_CHOICE
		const pinned = (session: number, tileId: string) =>
			$.evolve({ choiceFor: () => ({ session, choice: togglePin(choiceOf(session), tileId) }) })
		const isChatFor = (session: number) => $.model.chatFor?.session === session
		return VoiceStageMessage.match(message, {
			Dismissed: () => $.evolve(closing).send(VoiceCall, VoiceCallMessage.ClosedStage()),
			// The chat opens beside the call, which stays in view; pressed again, it closes.
			PressedChat: ({ session, channelId, href, userId }) =>
				isChatFor(session)
					? $.evolve({ chatFor: () => null })
					: $.run(ResolveCallChat.make({ session, channelId, href, userId })),
			ResolvedChat: ({ session, chat, exists, userId }) => {
				const opened = $.evolve({ chatFor: () => ({ session, chat, ready: exists, userId }) })
				return exists ? opened : opened.run(CreateCallChat.make({ session, chat, userId }))
			},
			// The channel opened instead: the view steps aside, onto it.
			OpenedCallChannel: () => $.evolve(closing).send(VoiceCall, VoiceCallMessage.ClosedStage()),
			CreatedChat: ({ session }) =>
				$.evolve({
					chatFor: (open) =>
						open !== null && open.session === session ? { ...open, ready: true } : open,
				}),
			FailedCreateChat: ({ session }) =>
				isChatFor(session) ? $.evolve({ chatFor: () => null }) : $.model,
			ClosedChat: () => $.evolve({ chatFor: () => null }),
			ResizedChat: ({ width }) => $.evolve({ chatWidth: () => width }),
			ChangedWindowFocus: ({ isFocused }) => $.evolve({ isWindowFocused: () => isFocused }),
			// One popover at a time: opening one closes the other.
			PressedVolume: ({ session, peerId }) => {
				const open = $.model.volumeFor
				const isOpen = open !== null && open.session === session && open.peerId === peerId
				return $.evolve({
					volumeFor: () => (isOpen ? null : { session, peerId }),
					devicesFor: () => null,
				})
			},
			PressedDevices: ({ session }) =>
				$.evolve({
					volumeFor: () => null,
					devicesFor: (open) => (open === session ? null : session),
				}),
			DismissedDevices: () => $.evolve({ devicesFor: () => null }),
			ChangedSetting: ({ setting }) => $.send(VoiceCall, settingMessage(setting)),
			DismissedVolume: () => $.evolve({ volumeFor: () => null }),
			ChangedVolume: ({ peerId, percent }) =>
				$.send(VoiceCall, VoiceCallMessage.ChangedPeerVolume({ peerId, volume: percent / 100 })),
			ToggledPeerMute: ({ peerId }) => $.send(VoiceCall, VoiceCallMessage.ToggledPeerMute({ peerId })),
			SelectedTileEntry: ({ session, tileId, peerId, id }) =>
				Match.value(id).pipe(
					Match.when(PIN_ENTRY, () => pinned(session, tileId)),
					Match.when(MUTE_ENTRY, () =>
						$.send(VoiceCall, VoiceCallMessage.ToggledPeerMute({ peerId })),
					),
					Match.when(RESET_ENTRY, () =>
						$.send(
							VoiceCall,
							VoiceCallMessage.ChangedPeerVolume({ peerId, volume: DEFAULT_PERCENT / 100 }),
						),
					),
					Match.orElse(() => $.model),
				),
			PressedMute: () => $.send(VoiceCall, VoiceCallMessage.PressedMute()),
			PressedDeafen: () => $.send(VoiceCall, VoiceCallMessage.PressedDeafen()),
			PressedCamera: () => $.send(VoiceCall, VoiceCallMessage.PressedCamera()),
			PressedScreenShare: () => $.send(VoiceCall, VoiceCallMessage.PressedScreenShare()),
			PressedLeave: () => $.evolve(closing).send(VoiceCall, VoiceCallMessage.PressedLeave()),
			PressedPin: ({ session, tileId }) => pinned(session, tileId),
			PickedLayout: ({ session, layout, shares }) =>
				$.evolve({
					choiceFor: () => ({ session, choice: chooseLayout(choiceOf(session), layout, shares) }),
				}),
			LearnedScreenShare: ({ canShare }) => $.evolve({ canShareScreen: () => canShare }),
		})
	},
	subscriptions: ({ props }) => [
		// The page changed under the view (a channel pressed in the sidebar): back to the panel. It
		// also runs once as the view mounts, when nothing is open.
		Subscription.make("route", [props.routeKey], () => Stream.make(M.Dismissed())),
		Subscription.make("escape", [], () => Stream.map(escapes, () => M.Dismissed())),
		Subscription.make("links", [], () => Stream.map(linkPresses, () => M.Dismissed())),
		Subscription.make("focus", [], () =>
			Stream.map(windowFocus, (isFocused) => M.ChangedWindowFocus({ isFocused })),
		),
		Subscription.make("capabilities", [], () =>
			Stream.fromEffect(
				Effect.flatMap(Effect.service(VoiceEngine), (engine) => engine.capabilities),
			).pipe(Stream.map(({ screenShare }) => M.LearnedScreenShare({ canShare: screenShare }))),
		),
	],
	view: (h, model) => {
		const voice = h.reads.voice
		const call = voice.call
		// Minimised, or no call: nothing here, and the surface around it hides (`VOICE_SLOT_EMPTY`).
		if (call === null || !voice.isStageOpen) return h.stack
		const isConnected = call.phase === "Connected"
		// Nothing is held before the call has connected: the key is not listened for.
		const talk = isConnected ? talkOf(voice) : null
		const buttons = {
			call,
			isMuted: voice.isMuted,
			isDeafened: voice.isDeafened,
			size: "regular" as const,
			on: actions,
			talk,
		}
		const self = selfOf(call)
		const isCameraOn = self?.cameraTrack != null
		const isSharing = self?.screenTrack != null
		const volumeFor = model.volumeFor?.session === call.session ? model.volumeFor.peerId : null
		const choice = model.choiceFor?.session === call.session ? model.choiceFor.choice : NO_CHOICE
		const tiles = tilesOf(call.peers)
		const arrangement = arrange(tiles, choice)
		const chatFor = model.chatFor?.session === call.session ? model.chatFor : null
		const draw = (tile: StageTile, place: TileInput["place"]) =>
			tileView(h, {
				session: call.session,
				tile,
				place,
				isPinned: arrangement.isPinned && arrangement.focusId === tile.id,
				setting: settingOf(voice.peerSettings, tile.peer.id),
				isVolumeOpen: tile.kind === "person" && volumeFor === tile.peer.id,
				talk: tile.kind === "person" && tile.peer.isSelf ? talk : null,
			})
		const stage = h.callStage
			.label(`Call in ${call.name}`)
			.layout(arrangement.layout)
			.header(header(h, call, arrangement.layout, tiles, chatFor !== null))
			.tiles(
				...(tiles.length === 0
					? [h.progress.key("joining").style("spinner").indeterminate().label(statusLabel(call))]
					: arrangement.main.map((tile) =>
							draw(tile, arrangement.layout === "spotlight" ? "large" : "grid"),
						)),
			)
		const drawn = (
			arrangement.strip.length === 0
				? stage
				: stage.strip(...arrangement.strip.map((tile) => draw(tile, "strip")))
		).controls(
			h.stack
				.key("controls")
				.density("compact")
				.align("center")
				.children(
					call.peers.length === 1
						? h.text.key("hint").role("caption").tone("muted").children(ALONE_HINT)
						: null,
					// One centred row, at a thumb's size on a phone.
					h.stack
						.key("buttons")
						.axis("horizontal")
						.density("compact")
						.align("center")
						.children(
							...toggleButtons(h, buttons),
							// Pressed is on, for these two: off is how a call starts, and no loss.
							h.button
								.key("camera")
								.label(isCameraOn ? "Turn camera off" : "Turn camera on")
								.icon(isCameraOn ? "video" : "video-off")
								.iconOnly()
								.toggle()
								.selected(isCameraOn)
								.disabled(!isConnected)
								.variant("ghost")
								.size("regular")
								.on("press", M.PressedCamera()),
							// Where the browser can capture a screen: not a phone's.
							model.canShareScreen || isSharing
								? h.button
										.key("share")
										.label(isSharing ? "Stop sharing" : "Share screen")
										.icon("screen-share")
										.iconOnly()
										.toggle()
										.selected(isSharing)
										.disabled(!isConnected)
										.variant("ghost")
										.size("regular")
										.on("press", M.PressedScreenShare())
								: null,
							devicesPopover(h, {
								isOpen: model.devicesFor === call.session,
								voice,
								size: "regular",
								onPress: M.PressedDevices({ session: call.session }),
								onDismiss: M.DismissedDevices(),
								onChange: (setting) => M.ChangedSetting({ setting }),
							}),
							leaveButton(h, buttons),
						),
				),
		)
		// Always the split, so opening the chat never draws the tiles (and their pictures) again.
		const split = h.splitView
			.key("call-split")
			.resizable(true)
			.resizeLabel("Resize call chat")
			.detailWidth(model.chatWidth ?? CHAT_WIDTH)
			.detailMin(CHAT_MIN)
			.detailMax(CHAT_MAX)
			.on("resize", ({ width }) => M.ResizedChat({ width }))
			.on("dismissDetail", () => M.ClosedChat())
		return (
			chatFor === null
				? split
				: split.detail(
						h.stack
							.key(CALL_CHAT_KEY)
							.density("none")
							.children(
								CallChatPanel(h, {
									key: chatFor.chat.threadChannelId,
									props: {
										threadChannelId: chatFor.chat.threadChannelId,
										messageId: chatFor.chat.messageId,
										parentChannelId: chatFor.chat.parentChannelId,
										organizationId: chatFor.chat.organizationId,
										userId: chatFor.userId,
										orgSlug: chatFor.chat.orgSlug,
										ready: chatFor.ready,
										linked: false,
										cdnUrl: h.props.cdnUrl,
										linkPreviewUrl: h.props.linkPreviewUrl,
										nowMs: h.props.nowMs,
										windowFocused: model.isWindowFocused,
										// A call's chat is never named by AI (`ThreadPanel`).
										isNaming: false,
										// The call is beside it: no card on top, and a bar that only closes.
										inCall: true,
									},
									onEmit: {
										RequestedClose: () => M.ClosedChat(),
										// Never asked: a call's chat has no "Generate thread name".
										RequestedGenerateName: () => undefined,
										// The view's Escape already leaves a field and the chat alone.
										ChangedOverlay: () => undefined,
									},
									fallback: () =>
										h.progress
											.key("chat-loading")
											.style("spinner")
											.indeterminate()
											.label("Loading the call's chat"),
								}),
							),
					)
		).children(drawn)
	},
})
