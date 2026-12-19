import { Locator, Scene } from "@effect/ui/testing"
import { OrganizationId } from "@hazel/schema"
import { IncomingCall, IncomingCallMessage as M } from "./IncomingCall"
import { JoinVoice, Navigate } from "../app/requests"
import { DM_CALL_RING_MS } from "@hazel/domain/rpc"
import { ChannelId, UserId } from "@hazel/schema"
import { describe, expect, it } from "vitest"
import { callKeyOf, type DmCallRow, ringingCallOf } from "./incoming"

const dm1 = ChannelId.make("00000000-0000-4000-8000-0000000000d1")
const dm2 = ChannelId.make("00000000-0000-4000-8000-0000000000d2")
const ada = UserId.make("00000000-0000-4000-8000-00000000000a")
const abe = UserId.make("00000000-0000-4000-8000-00000000000b")
const me = UserId.make("00000000-0000-4000-8000-00000000000e")

const row = (overrides: Partial<DmCallRow>): DmCallRow => ({
	channelId: dm1,
	channelType: "single",
	channelName: "",
	userId: ada,
	name: "Ada Lovelace",
	avatarUrl: null,
	joinedAtMs: 1_000,
	...overrides,
})

const ring = (rows: ReadonlyArray<DmCallRow>, nowMs = 2_000, handled: ReadonlyArray<string> = []) =>
	ringingCallOf({ rows, userId: me, nowMs, handled })

describe("ringingCallOf", () => {
	it("rings for a DM call the user is not in, from whoever started it", () => {
		expect(ring([row({}), row({ userId: abe, name: "Abe", joinedAtMs: 1_500 })])).toEqual({
			key: callKeyOf(dm1, 1_000),
			channelId: dm1,
			callerName: "Ada Lovelace",
			callerAvatarUrl: null,
			groupName: null,
			title: "Ada Lovelace",
			startedAtMs: 1_000,
		})
	})

	it("stops once the user is in the call, the ring window passed, or it was handled", () => {
		expect(ring([row({}), row({ userId: me, joinedAtMs: 1_200 })])).toBeNull()
		expect(ring([row({})], 1_000 + DM_CALL_RING_MS)).toBeNull()
		expect(ring([row({})], 2_000, [callKeyOf(dm1, 1_000)])).toBeNull()
	})

	it("a call that starts again after it ended rings again", () => {
		expect(ring([row({ joinedAtMs: 5_000 })], 6_000, [callKeyOf(dm1, 1_000)])?.startedAtMs).toBe(5_000)
	})

	it("a named group DM says where; the newest of several calls rings", () => {
		const call = ring([
			row({}),
			row({ channelId: dm2, channelType: "direct", channelName: "Design", joinedAtMs: 1_800 }),
		])
		expect(call?.channelId).toBe(dm2)
		expect(call?.groupName).toBe("Design")
		expect(call?.title).toBe("Design")
	})

	it("a server clock ahead of this one counts as just started", () => {
		expect(ring([row({ joinedAtMs: 10_000 })], 2_000)).not.toBeNull()
	})
})

it("keeps a working answer path until ready and after refusal, ignoring old popup actions", () => {
	const organizationId = OrganizationId.make("00000000-0000-4000-8000-0000000000cc")
	const now = Date.now() - 200
	const key = callKeyOf(dm1, now)
	const popup = `popup:${JSON.stringify(key)}`
	const accept = Locator.make("Accept", (root) =>
		Locator.all(root, Locator.tag("ts:button")).filter((node) => node.props?.["label"] === "Accept"),
	)
	const initial = Scene.start(IncomingCall, {
		organizationId,
		userId: me,
		orgSlug: "hazel",
		soundEnabled: true,
		soundVolume: 1,
		ringsElsewhere: false,
	}).subscription(
		`calls:${JSON.stringify(organizationId)},${JSON.stringify(me)}`,
		M.ReceivedRows({ rows: [row({ joinedAtMs: now })] }),
	)
	expect(initial.all(accept)).toHaveLength(1)
	const ready = initial.subscription(popup, M.WindowChanged({ key, visible: true }))
	expect(ready.all(accept)).toHaveLength(0)
	const inline = ready
		.subscription(popup, M.WindowChanged({ key, visible: false }))
		.subscription(popup, M.WindowChanged({ key: "old", visible: true }))
		.subscription(popup, M.PressedAccept({ key: "old" }))
		.subscription(popup, M.PressedDecline({ key: "old" }))
	expect(inline.all(accept)).toHaveLength(1)
	inline
		.fire(accept, "press", {})
		.expectExact(Navigate, JoinVoice.make({ channelId: dm1, name: "Ada Lovelace" }))
})

it("only shows a system-owned call inline for a live matching fallback", () => {
	const organizationId = OrganizationId.make("00000000-0000-4000-8000-0000000000cc")
	const now = Date.now() - 200
	const key = callKeyOf(dm1, now)
	const popup = "popup:" + JSON.stringify(key)
	const calls = "calls:" + JSON.stringify(organizationId) + "," + JSON.stringify(me)
	const initial = Scene.start(IncomingCall, {
		organizationId,
		userId: me,
		orgSlug: "hazel",
		soundEnabled: true,
		soundVolume: 1,
		ringsElsewhere: true,
	}).subscription(calls, M.ReceivedRows({ rows: [row({ joinedAtMs: now })] }))
	const actions = Locator.tag("ts:button")
	expect(initial.all(actions)).toHaveLength(0)
	const old = initial.subscription(popup, M.SystemFallback({ key: "old", allowed: true }))
	expect(old.all(actions)).toHaveLength(0)
	const active = old.subscription(popup, M.SystemFallback({ key, allowed: true }))
	expect(active.all(actions)).toHaveLength(2)
	const hidden = active.subscription(popup, M.SystemFallback({ key, allowed: false }))
	expect(hidden.all(actions)).toHaveLength(0)
	hidden.subscription(popup, M.PressedAccept({ key })).expectExact()
	const replacement = hidden.subscription(calls, M.ReceivedRows({ rows: [row({ joinedAtMs: now + 50 })] }))
	expect(replacement.all(actions)).toHaveLength(0)
})
