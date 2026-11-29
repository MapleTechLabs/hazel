// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call where you can always reach it. `panel` sits over the account card in the sidebar: the
 * status with its signal, the channel, the provider, your own avatar (ringed while you talk) and the
 * call's buttons. `bar` is the same call in one row, for a phone and for a wide screen with no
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
	statsRows,
	statusLabel,
	switchButton,
	toggleButtons,
} from "./parts"
import { type Call, PROVIDER_LABEL, VoiceCall, VoiceCallMessage } from "./VoiceCall"

export const VoicePanelMessage = UiSchema.TaggedEnum({
	PressedStatus: { session: Schema.Finite },
	DismissedStats: {},
	PressedDevices: { session: Schema.Finite },
	DismissedDevices: {},
	PressedStage: {},
	PressedMute: {},
	PressedDeafen: {},
	PressedLeave: {},
	PressedSwitchProvider: {},
	PickedInput: { deviceId: Schema.NullOr(Schema.String) },
	PickedOutput: { deviceId: Schema.NullOr(Schema.String) },
})
export type VoicePanelMessage = typeof VoicePanelMessage.Type

const M = VoicePanelMessage
type H = Hazel.H<VoicePanelMessage>

const actions: CallActions<VoicePanelMessage> = {
	mute: M.PressedMute(),
	deafen: M.PressedDeafen(),
	leave: M.PressedLeave(),
	switchProvider: M.PressedSwitchProvider(),
}

const providerBadge = (h: H, call: Call) =>
	h.badge.key("provider").label(PROVIDER_LABEL[call.provider]).style("quiet").size("small")

/** The status row; pressing it opens the connection's numbers under it. */
const statusPopover = (h: H, call: Call, isOpen: boolean) => {
	const signal = signalOf(call)
	return h.popover
		.key("stats")
		.open(isOpen)
		.anchor(
			h.item
				.key("status")
				.title(statusLabel(call.phase))
				.subtitle(signal.label)
				.leading(h.icon.name(signal.name).tint(signal.tint))
				.trailing(providerBadge(h, call))
				.on("press", M.PressedStatus({ session: call.session })),
		)
		.on("dismiss", M.DismissedStats())
		.children(
			h.frame
				.surface("overlay")
				.children(
					h.stack
						.key("heading")
						.axis("horizontal")
						.density("compact")
						.align("center")
						.children(
							h.text.role("label").strong().children("Connection"),
							h.spacer,
							providerBadge(h, call),
						),
					...statsRows(h, call.stats),
				),
		)
}

const stageButton = (h: H, size: "small" | "regular") =>
	h.button
		.key("stage")
		.label("Open call view")
		.icon("maximize")
		.iconOnly()
		.variant("ghost")
		.size(size)
		.on("press", M.PressedStage())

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
			PressedStatus: ({ session }) =>
				$.evolve({ statsFor: (open) => (open === session ? null : session) }),
			DismissedStats: () => $.evolve({ statsFor: () => null }),
			PressedDevices: ({ session }) =>
				$.evolve({ devicesFor: (open) => (open === session ? null : session) }),
			DismissedDevices: () => $.evolve({ devicesFor: () => null }),
			PressedStage: () => $.send(VoiceCall, VoiceCallMessage.OpenedStage()),
			PressedMute: () => $.send(VoiceCall, VoiceCallMessage.PressedMute()),
			PressedDeafen: () => $.send(VoiceCall, VoiceCallMessage.PressedDeafen()),
			// The call ends, and with it whatever this panel had open.
			PressedLeave: () =>
				$.set({ statsFor: null, devicesFor: null }).send(VoiceCall, VoiceCallMessage.PressedLeave()),
			PressedSwitchProvider: () => $.send(VoiceCall, VoiceCallMessage.PressedSwitchProvider()),
			PickedInput: ({ deviceId }) => $.send(VoiceCall, VoiceCallMessage.PickedInput({ deviceId })),
			PickedOutput: ({ deviceId }) => $.send(VoiceCall, VoiceCallMessage.PickedOutput({ deviceId })),
		}),
	view: (h, model) => {
		const voice = h.reads.voice
		const call = voice.call
		if (call === null) return h.stack
		const buttons = { call, isMuted: voice.isMuted, isDeafened: voice.isDeafened, on: actions }
		if (h.props.layout === "bar") {
			// One row a thumb can use: where the call is, the mic, hanging up, and the way to the rest.
			const touch = { ...buttons, size: "regular" as const }
			const signal = signalOf(call)
			const [mute] = toggleButtons(h, touch)
			return h.frame.surface("inset").children(
				h.stack
					.axis("horizontal")
					.density("compact")
					.align("center")
					.children(
						selfAvatar(h, call),
						h.icon.key("signal").name(signal.name).tint(signal.tint),
						h.stack
							.key("where")
							.density("none")
							.children(
								h.text.role("label").strong().truncate().children(statusLabel(call.phase)),
								h.text
									.role("caption")
									.tone("muted")
									.truncate()
									.children(`${call.name} · ${PROVIDER_LABEL[call.provider]}`),
							),
						h.spacer,
						mute,
						stageButton(h, "regular"),
						leaveButton(h, touch),
					),
			)
		}
		const pointer = { ...buttons, size: "small" as const }
		return h.frame.surface("inset").children(
			statusPopover(h, call, model.statsFor === call.session),
			h.stack
				.key("channel")
				.axis("horizontal")
				.density("compact")
				.align("center")
				.children(
					h.link.key("link").label(call.name).href(call.href).tone("muted"),
					h.spacer,
					stageButton(h, "small"),
				),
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
						inputId: voice.inputId,
						outputId: voice.outputId,
						size: "small",
						onPress: M.PressedDevices({ session: call.session }),
						onDismiss: M.DismissedDevices(),
						onPickInput: (deviceId) => M.PickedInput({ deviceId }),
						onPickOutput: (deviceId) => M.PickedOutput({ deviceId }),
					}),
					switchButton(h, pointer),
					leaveButton(h, pointer, "quiet"),
				),
		)
	},
})
