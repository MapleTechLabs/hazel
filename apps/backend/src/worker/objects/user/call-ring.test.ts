import { DM_CALL_RING_MS } from "@hazel/domain/rpc"
import type { ChannelId, UserId } from "@hazel/schema"
import { describe, expect, it } from "vitest"
import {
	callApnsPayloadOf,
	callEndedVoipPayloadOf,
	callVoipPayloadOf,
	isRinging,
	voipTopicOf,
} from "./call-ring"

describe("call ring push", () => {
	it("rings with the app's ringtone, through Focus, without touching the badge", () => {
		const payload = callApnsPayloadOf({
			channelId: "c1" as ChannelId,
			startedAt: 1_000,
			token: "t",
			title: "Ada Lovelace",
			body: "Incoming call",
			path: "/acme/chat/c1",
			sender: { id: "u1" as UserId, name: "Ada Lovelace" },
		})
		expect(payload.aps).toEqual({
			alert: { title: "Ada Lovelace", body: "Incoming call" },
			sound: "ring.caf",
			"interruption-level": "time-sensitive",
			"thread-id": "c1",
			"mutable-content": 1,
			category: "CALL",
		})
		expect(payload.aps.badge).toBeUndefined()
		expect(payload.hazel).toMatchObject({ kind: "call", path: "/acme/chat/c1", channelId: "c1" })
	})

	it("rings only inside the ring window", () => {
		expect(isRinging(1_000, 1_000)).toBe(true)
		expect(isRinging(1_000, 1_000 + DM_CALL_RING_MS - 1)).toBe(true)
		expect(isRinging(1_000, 1_000 + DM_CALL_RING_MS)).toBe(false)
	})

	it("rings PushKit with an empty aps and the call in hazel", () => {
		expect(
			callVoipPayloadOf({
				channelId: "c1" as ChannelId,
				startedAt: 1_000,
				token: "t",
				title: "Ada Lovelace · Lunch",
				body: "Incoming call in Lunch",
				path: "/acme/chat/c1",
				sender: { id: "u1" as UserId, name: "Ada Lovelace" },
				conversation: "Lunch",
			}),
		).toEqual({
			aps: {},
			hazel: {
				kind: "call",
				channelId: "c1",
				startedAt: 1_000,
				title: "Ada Lovelace · Lunch",
				body: "Incoming call in Lunch",
				path: "/acme/chat/c1",
				conversation: "Lunch",
				sender: { id: "u1", name: "Ada Lovelace" },
			},
		})
		expect(voipTopicOf("app.hazel.ios")).toBe("app.hazel.ios.voip")
	})

	it("cancels with the ring's startedAt and why", () => {
		expect(
			callEndedVoipPayloadOf({
				channelId: "c1" as ChannelId,
				startedAt: 1_000,
				token: "t",
				reason: "answered",
			}),
		).toEqual({
			aps: {},
			hazel: { kind: "callEnded", channelId: "c1", startedAt: 1_000, reason: "answered" },
		})
	})
})
