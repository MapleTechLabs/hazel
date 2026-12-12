/**
 * The call on a phone (`PhoneShell`): the shared call's surfaces (`../voice`), placed where a phone
 * has room for them. The call itself (`VoiceCall`) wraps the shell; its one-row bar (`VoicePanel`)
 * rides over the tab bar; its full view (`VoiceStage`) is a sheet over everything, open while the
 * call says so (`isStageOpen`). The call's chat beside it is the phone's own conversation screen on
 * the call card's thread. The media and the rest the call needs of the phone are the host's
 * (`CallMedia`, `CallHost`: the iOS app's `script/voice.ts`).
 */
import { Component, UiSchema } from "@effect/ui"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import { HostedChannelScreen } from "../chat/hosted"
import { ThreadPanelEvents, ThreadPanelProps } from "../chat/pages/channel/ThreadPanel"
import { VoiceCallMessage } from "../voice/call-state"
import { VoiceCall } from "../voice/VoiceCall"
import { makeVoiceStage } from "../voice/VoiceStage"

/**
 * The call's chat on a phone: the call card's thread as the phone shows any conversation, once the
 * thread exists. The stage puts it in a sheet over the tiles (`splitView`'s detail on a phone).
 */
const PhoneCallChat = Hazel.component({
	name: "PhoneCallChat",
	props: ThreadPanelProps,
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({}),
	events: ThreadPanelEvents,
}).make({
	init: () => ({}),
	update: {},
	view: (h) =>
		h.props.ready
			? HostedChannelScreen(h, {
					key: h.props.threadChannelId,
					props: {
						orgSlug: h.props.orgSlug,
						channelId: h.props.threadChannelId,
						organizationId: h.props.organizationId,
						userId: h.props.userId,
						cdnUrl: h.props.cdnUrl,
						linkPreviewUrl: h.props.linkPreviewUrl,
						nowMs: h.props.nowMs,
					},
				})
			: h.progress
					.key("chat-loading")
					.style("spinner")
					.indeterminate()
					.label("Loading the call's chat"),
})

/** The call's full view on a phone, beside its chat (all in the bundle: nothing to load). */
export const PhoneVoiceStage = makeVoiceStage(
	Component.lazy("CallChatPanel", () => Promise.resolve(PhoneCallChat)),
)

export const PhoneCallSheetProps = Schema.Struct({
	/** Where the app is: going anywhere else steps the view aside (`VoiceStage`'s `routeKey`). */
	routeKey: Schema.String,
	nowMs: Schema.Finite,
	cdnUrl: Schema.String,
	linkPreviewUrl: Schema.String,
})

const PhoneCallSheetMessage = UiSchema.TaggedEnum({
	/** The sheet was swiped away: the call goes on, in its bar. */
	Dismissed: {},
})

/**
 * The call's full view in a sheet over the whole app, open while the call shows it in full. The
 * stage inside stays mounted while the sheet is closed, so what was pinned or opened in it is kept
 * for the call, as on the web.
 */
export const PhoneCallSheet = Hazel.component({
	name: "PhoneCallSheet",
	props: PhoneCallSheetProps,
	model: Schema.Struct({}),
	message: PhoneCallSheetMessage,
	reads: { voice: { owner: VoiceCall, report: () => ({ statsFor: null }) } },
	restore: false,
}).make({
	init: () => ({}),
	update: {
		Dismissed: ($) => $.send(VoiceCall, VoiceCallMessage.ClosedStage()),
	},
	view: (h) => {
		const voice = h.reads.voice
		return h.sheet
			.key("call")
			.open(voice.call !== null && voice.isStageOpen)
			.detent("large")
			.fill()
			.on("dismiss", PhoneCallSheetMessage.Dismissed())
			.children(PhoneVoiceStage(h, { key: "stage", props: h.props }))
	},
})
