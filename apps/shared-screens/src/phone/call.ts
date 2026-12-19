/**
 * The call on a phone (`PhoneShell`): the shared call's surfaces (`../voice`), placed where a phone
 * has room for them. The call itself (`VoiceCall`) wraps the shell; its one-row bar (`VoicePanel`)
 * rides over the tab bar; its full view (`VoiceStage`) is a sheet over everything, open while the
 * call says so (`isStageOpen`). The call's chat beside it is the channel page's thread panel on the
 * call card's thread (`HostedThreadPanel`, as on the web). The media and the rest the call needs of the phone are the host's
 * (`CallMedia`, `CallHost`: the iOS app's `script/voice.ts`).
 */
import { Component, UiSchema } from "@effect/ui"
import * as Apple from "@hazel/ui/vocabulary/apple"
import { Tessera } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import { HostedThreadPanel } from "../chat/pages/channel/thread-panel-hosted"
import { VoiceCallMessage } from "../voice/call-state"
import { VoiceCall } from "../voice/VoiceCall"
import { makeVoiceStage } from "../voice/VoiceStage"

/** The call's full view on a phone, beside its chat (all in the bundle: nothing to load). */
export const PhoneVoiceStage = makeVoiceStage(
	// The call card's thread as the channel page's thread panel, as on the web.
	Component.lazy("CallChatPanel", () => Promise.resolve(HostedThreadPanel)),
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
export const PhoneCallSheet = Tessera.component({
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
			.annotate(Tessera.Presentation, "adaptive")
			.key("call")
			.open(voice.call !== null && voice.isStageOpen)
			.annotate(Apple.Detents, ["large"])
			.annotate(Apple.DragIndicator, "visible")
			.fill()
			.on("dismiss", PhoneCallSheetMessage.Dismissed())
			.children(PhoneVoiceStage(h, { key: "stage", props: h.props }))
	},
})
