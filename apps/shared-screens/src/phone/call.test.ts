// @effect-diagnostics experimentalApiUsage:off
import { ChannelId } from "@hazel/schema"
import { describe, expect, it } from "vitest"
import { callStatus, peerDetail, type PhoneCallPeer, type PhoneCallState } from "./call"

const peer = (over: Partial<PhoneCallPeer> = {}): PhoneCallPeer => ({
	id: "ada",
	name: "Ada",
	avatarUrl: null,
	isSelf: false,
	isMuted: false,
	isDeafened: false,
	isSpeaking: false,
	...over,
})

const call = (over: Partial<PhoneCallState> = {}): PhoneCallState => ({
	channelId: ChannelId.make("00000005-0000-4000-8000-000000000001"),
	name: "general",
	phase: "Connected",
	peers: [peer({ isSelf: true })],
	isMuted: false,
	isDeafened: false,
	outputs: [],
	output: null,
	isMicDenied: false,
	...over,
})

describe("phone call", () => {
	it("says the call's state, then who is in it", () => {
		expect(callStatus(call({ phase: "Joining" }))).toBe("Connecting…")
		expect(callStatus(call({ phase: "Reconnecting" }))).toBe("Reconnecting…")
		expect(callStatus(call())).toBe("Only you")
		expect(callStatus(call({ peers: [peer({ isSelf: true }), peer({ id: "grace" })] }))).toBe("2 people")
	})

	it("says a peer's state under their name, deafened first", () => {
		expect(peerDetail(peer())).toBeUndefined()
		expect(peerDetail(peer({ isSpeaking: true }))).toBe("Speaking")
		expect(peerDetail(peer({ isMuted: true, isSpeaking: true }))).toBe("Muted")
		expect(peerDetail(peer({ isMuted: true, isDeafened: true }))).toBe("Deafened")
	})
})
