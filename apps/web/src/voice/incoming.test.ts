import { DM_CALL_RING_MS } from "@hazel/domain/rpc"
import { describe, expect, it } from "vitest"
import { callKeyOf, type DmCallRow, ringingCallOf } from "./incoming"

const row = (overrides: Partial<DmCallRow>): DmCallRow => ({
	channelId: "dm-1",
	channelType: "single",
	channelName: "",
	userId: "ada",
	name: "Ada Lovelace",
	avatarUrl: null,
	joinedAtMs: 1_000,
	...overrides,
})

const ring = (rows: ReadonlyArray<DmCallRow>, nowMs = 2_000, handled: ReadonlyArray<string> = []) =>
	ringingCallOf({ rows, userId: "me", nowMs, handled })

describe("ringingCallOf", () => {
	it("rings for a DM call the user is not in, from whoever started it", () => {
		expect(ring([row({}), row({ userId: "abe", name: "Abe", joinedAtMs: 1_500 })])).toEqual({
			key: callKeyOf("dm-1", 1_000),
			channelId: "dm-1",
			callerName: "Ada Lovelace",
			callerAvatarUrl: null,
			groupName: null,
			title: "Ada Lovelace",
			startedAtMs: 1_000,
		})
	})

	it("stops once the user is in the call, the ring window passed, or it was handled", () => {
		expect(ring([row({}), row({ userId: "me", joinedAtMs: 1_200 })])).toBeNull()
		expect(ring([row({})], 1_000 + DM_CALL_RING_MS)).toBeNull()
		expect(ring([row({})], 2_000, [callKeyOf("dm-1", 1_000)])).toBeNull()
	})

	it("a call that starts again after it ended rings again", () => {
		expect(ring([row({ joinedAtMs: 5_000 })], 6_000, [callKeyOf("dm-1", 1_000)])?.startedAtMs).toBe(5_000)
	})

	it("a named group DM says where; the newest of several calls rings", () => {
		const call = ring([
			row({}),
			row({ channelId: "dm-2", channelType: "direct", channelName: "Design", joinedAtMs: 1_800 }),
		])
		expect(call?.channelId).toBe("dm-2")
		expect(call?.groupName).toBe("Design")
		expect(call?.title).toBe("Design")
	})

	it("a server clock ahead of this one counts as just started", () => {
		expect(ring([row({ joinedAtMs: 10_000 })], 2_000)).not.toBeNull()
	})
})
