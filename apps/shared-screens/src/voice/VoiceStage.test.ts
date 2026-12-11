import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { ChannelId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { Effect } from "effect"
import { Component } from "@effect/ui"
import { VoiceCallMessage } from "./call-state"
import { CreateCallChat, ResolveCallChat, VoiceStageMessage as M } from "./stage-message"
import { initialModel, VoiceCall } from "./VoiceCall"
import { makeVoiceStage } from "./VoiceStage"

/** The view on the shared thread panel: these stories never draw the chat. */
const VoiceStage = makeVoiceStage(
	Component.lazy("CallChatPanel", () =>
		import("../chat/pages/channel/ThreadPanel").then((module) => module.ThreadPanel),
	),
)

const props = {
	routeKey: "general",
	nowMs: 0,
	cdnUrl: "https://cdn.test",
	linkPreviewUrl: "https://link-preview.test",
}
const channelId = ChannelId.make("00000001-0000-4000-8000-000000000001")
const userId = UserId.make("00000002-0000-4000-8000-000000000001")
const chat = {
	threadChannelId: ChannelId.make("00000003-0000-4000-8000-000000000001"),
	messageId: MessageId.make("00000004-0000-4000-8000-000000000001"),
	parentChannelId: channelId,
	organizationId: OrganizationId.make("00000005-0000-4000-8000-000000000001"),
	orgSlug: "hazel",
}
/** No call on screen: the chat's state is the update's, whatever is drawn. */
const shared = {
	call: initialModel.call,
	isMuted: initialModel.isMuted,
	isDeafened: initialModel.isDeafened,
	isStageOpen: initialModel.isStageOpen,
	peerSettings: initialModel.peerSettings,
	inputId: initialModel.inputId,
	outputId: initialModel.outputId,
	cameraId: initialModel.cameraId,
	noise: initialModel.noise,
	noiseFallback: initialModel.noiseFallback,
	inputMode: initialModel.inputMode,
	sensitivity: initialModel.sensitivity,
	talkKey: initialModel.talkKey,
	isTalking: initialModel.isTalking,
}
const stage = Story.make(VoiceStage, props).pipe(Effect.map((s) => s.shared(VoiceCall, shared)))
const pressed = { session: 1, channelId, href: "/hazel/chat/general", userId }

describe("the call's chat", () => {
	it.effect("opens beside the call, which stays open, and closes on a second press", () =>
		Effect.gen(function* () {
			const s = yield* stage
			s.send(M.PressedChat(pressed)).expectExact(ResolveCallChat.make(pressed))
			s.resolve(ResolveCallChat, M.ResolvedChat({ session: 1, chat, exists: true, userId }))
			assert.deepStrictEqual(s.model.chatFor, { session: 1, chat, ready: true, userId })
			s.send(M.PressedChat(pressed)).expectNone()
			assert.isNull(s.model.chatFor)
		}),
	)

	it.effect("a chat not made yet opens at once and is made under it", () =>
		Effect.gen(function* () {
			const s = yield* stage
			s.send(M.PressedChat(pressed)).expectExact(ResolveCallChat.make(pressed))
			s.resolve(ResolveCallChat, M.ResolvedChat({ session: 1, chat, exists: false, userId }))
			assert.strictEqual(s.model.chatFor?.ready, false)
			s.expectExact(CreateCallChat.make({ session: 1, chat, userId }))
			s.resolve(CreateCallChat, M.CreatedChat({ session: 1 }))
			assert.strictEqual(s.model.chatFor?.ready, true)
		}),
	)

	it.effect("a chat that could not be made closes; a call with none steps aside onto its channel", () =>
		Effect.gen(function* () {
			const s = yield* stage
			s.send(M.PressedChat(pressed)).expectExact(ResolveCallChat.make(pressed))
			s.resolve(ResolveCallChat, M.ResolvedChat({ session: 1, chat, exists: false, userId }))
			s.expectExact(CreateCallChat)
			s.resolve(CreateCallChat, M.FailedCreateChat({ session: 1 }))
			assert.isNull(s.model.chatFor)
			s.send(M.PressedChat(pressed)).expectExact(ResolveCallChat)
			s.resolve(ResolveCallChat, M.OpenedCallChannel())
			s.sent(VoiceCall, VoiceCallMessage.ClosedStage())
		}),
	)
})
