import { Locator, Scene } from "@effect/ui/testing"
import { ChannelId } from "@hazel/schema"
import { describe, expect, it } from "vitest"
import { VoiceCallMessage } from "../voice/call-state"
import { initialModel, VoiceCall } from "../voice/VoiceCall"
import { PhoneCallSheet } from "./call"

/** The phone's call sheet: open while the call is shown in full, and a swipe away minimises it. */

const props = {
	routeKey: "general",
	nowMs: 0,
	cdnUrl: "https://cdn.test",
	linkPreviewUrl: "https://link-preview.test",
}

const call = {
	session: 1,
	channelId: ChannelId.make("00000005-0000-4000-8000-000000000001"),
	name: "general",
	href: "/hazel/chat/00000005-0000-4000-8000-000000000001",
	phase: "Connected" as const,
	credentials: null,
	quality: "good" as const,
	peers: [],
	stats: null,
	isAudioBlocked: false,
}

/** The call as its readers see it (`VoiceCall`'s `shares`). */
const voice = (overrides: { readonly call: typeof call | null; readonly isStageOpen: boolean }) => ({
	call: overrides.call,
	isMuted: initialModel.isMuted,
	isDeafened: initialModel.isDeafened,
	isStageOpen: overrides.isStageOpen,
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
})

const sheet = Locator.tag("ts:sheet")
/** A closed sheet leaves `open` out. */
const isOpen = (s: { get: (locator: Locator.Locator) => Locator.Node }) =>
	s.get(sheet).props?.["open"] === true

describe("the phone's call sheet", () => {
	it("is closed without a call, and while the call is minimised", () => {
		const s = Scene.start(PhoneCallSheet, props).shared(
			VoiceCall,
			voice({ call: null, isStageOpen: true }),
		)
		expect(isOpen(s)).toBe(false)
		s.shared(VoiceCall, voice({ call, isStageOpen: false }))
		expect(isOpen(s)).toBe(false)
	})

	it("opens while the call is shown in full, and closes with it", () => {
		const s = Scene.start(PhoneCallSheet, props).shared(VoiceCall, voice({ call, isStageOpen: true }))
		expect(isOpen(s)).toBe(true)
		expect(s.get(sheet).props?.["annotations"]).toEqual({
			"tessera.presentation": "adaptive",
			"apple.detents": ["large"],
			"apple.dragIndicator": "visible",
		})
		s.shared(VoiceCall, voice({ call, isStageOpen: false }))
		expect(isOpen(s)).toBe(false)
	})

	it("swiped away, minimises the call, which goes on in its bar", () => {
		Scene.start(PhoneCallSheet, props)
			.shared(VoiceCall, voice({ call, isStageOpen: true }))
			.fire(sheet, "dismiss")
			.sent(VoiceCall, VoiceCallMessage.ClosedStage())
	})
})
