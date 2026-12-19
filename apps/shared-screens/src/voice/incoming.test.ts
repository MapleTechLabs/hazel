import { Locator, Scene } from "@effect/ui/testing"
import { OrganizationId } from "@hazel/schema"
import { IncomingCall, incomingCallWithRows, IncomingCallMessage as M } from "./IncomingCall"
import { appRequestsLayer, JoinVoice, Navigate } from "../app/requests"
import { DM_CALL_RING_MS } from "@hazel/domain/rpc"
import { ChannelId, UserId } from "@hazel/schema"
import { describe, expect, it } from "vitest"
import { Effect, Stream } from "effect"
import { CallHost, quietCallHost } from "./host"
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

describe("CallKit fallback ownership", () => {
	const organizationId = OrganizationId.make("00000000-0000-4000-8000-0000000000cc")
	const calls = "calls:" + JSON.stringify(organizationId) + "," + JSON.stringify(me)
	const buttons = Locator.tag("ts:button")
	const action = (label: string) =>
		Locator.make(label, (root) =>
			Locator.all(root, buttons).filter((node) => node.props?.["label"] === label),
		)
	const props = {
		organizationId,
		userId: me,
		orgSlug: "hazel",
		soundEnabled: true,
		soundVolume: 1,
		ringsElsewhere: true,
	}
	const start = () => Scene.start(IncomingCall, props)
	it("runs a fresh eligibility check between the poll and acting on the press", async () => {
		const now = Date.now() - 350
		const key = callKeyOf(dm1, now)
		const incoming = incomingCallWithRows(() => Stream.empty)
		const reads: Array<[string, number]> = []
		const host = CallHost.of({
			...quietCallHost,
			canOfferAnswer: (channelId, startedAt) =>
				Effect.sync(() => {
					reads.push([channelId, startedAt])
					return reads.length === 1
				}),
		})
		const first = incoming.update(
			incoming.init(props).model,
			M.ReceivedRows({ rows: [row({ joinedAtMs: now })] }),
			props,
		)
		const observe = async (model: typeof first.model, name: string) => {
			const hook = incoming.subscriptions?.(model, props).find((s) => s.name === name)
			if (!hook) throw new Error("Missing " + name)
			const messages = await hook.stream.pipe(
				Stream.take(1),
				Stream.runCollect,
				Effect.provideService(CallHost, host),
				Effect.provide(
					appRequestsLayer((request) => {
						throw new Error("Unexpected request " + request._tag)
					}),
				),
				Effect.runPromise,
			)
			if (!messages[0]) throw new Error("Missing result for " + name)
			return incoming.update(model, messages[0], props)
		}
		const offered = await observe(first.model, "popup")
		expect(offered.model.inlineKey).toBe(key)
		const press = incoming.update(offered.model, M.PressedAccept({ key }), props)
		expect(press.commands).toHaveLength(0)
		const cancelled = await observe(press.model, "verify")
		expect(reads).toEqual([
			[dm1, now],
			[dm1, now],
		])
		expect(cancelled.commands).toHaveLength(0)
		expect(cancelled.model.handled).toEqual([])
		expect(cancelled.model.inlineKey).toBeNull()
	})

	const group = () => {
		const now = Date.now() - 1500
		const key = callKeyOf(dm1, now)
		const popup = "popup:" + JSON.stringify(key)
		const a = row({ channelType: "direct", channelName: "Design", joinedAtMs: now })
		const b = { ...a, userId: abe, name: "Abe", joinedAtMs: now + 500 }
		const active = start()
			.subscription(calls, M.ReceivedRows({ rows: [a, b] }))
			.subscription(popup, M.SystemFallback({ key, allowed: true }))
		return { active, key, popup, b, now }
	}

	it("retains a continuing group ring only for the original interval", () => {
		const { active, now, b } = group()
		const continuing = active.subscription(calls, M.ReceivedRows({ rows: [b] }))
		expect(continuing.all(buttons)).toHaveLength(2)
		expect(
			continuing
				.subscription("clock:true", M.TickedClock({ nowMs: now + DM_CALL_RING_MS }))
				.all(buttons),
		).toHaveLength(0)
		const next = continuing.subscription(
			calls,
			M.ReceivedRows({ rows: [{ ...b, joinedAtMs: now + 1200 }] }),
		)
		expect(next.all(buttons)).toHaveLength(0)
	})

	it("uses the original timestamp when first observing an already reduced group", () => {
		const { key, popup, now, b } = group()
		const late = start().subscription(calls, M.ReceivedRows({ rows: [{ ...b, callStartedAtMs: now }] }))
		expect(late.subscription(popup, M.SystemFallback({ key, allowed: true })).all(buttons)).toHaveLength(
			2,
		)
	})

	it.each(["Accept", "Decline"])(
		"rechecks %s on a separate native read and drops a cancelled press",
		(label) => {
			const { active, key, popup } = group()
			const pending = active.fire(action(label), "press", {}).expectExact()
			expect(pending.all(buttons)).toHaveLength(2)
			const cancelled = pending
				.subscription("verify:1", M.VerifiedFallback({ key, request: 1, allowed: false }))
				.expectExact()
			expect(cancelled.all(buttons)).toHaveLength(0)
			expect(
				cancelled.subscription(popup, M.SystemFallback({ key, allowed: true })).all(buttons),
			).toHaveLength(2)
		},
	)

	it("confirms the first press once despite a competing action", () => {
		const { active, key } = group()
		const pending = active
			.fire(action("Accept"), "press", {})
			.fire(action("Decline"), "press", {})
			.expectExact()
		const allowed = M.VerifiedFallback({ key, request: 1, allowed: true })
		pending
			.subscription("verify:1", allowed)
			.expectExact(Navigate, JoinVoice.make({ channelId: dm1, name: "Design" }))
	})
	it("drops an outstanding approval after a different call starts in the same group", () => {
		const { active, key, now, b } = group()
		const pending = active.fire(action("Accept"), "press", {}).expectExact()
		const allowed = M.VerifiedFallback({ key, request: 1, allowed: true })
		const replaced = pending.subscription(
			calls,
			M.ReceivedRows({ rows: [{ ...b, joinedAtMs: now + 1200 }] }),
		)
		replaced.subscription("popup:" + JSON.stringify(callKeyOf(dm1, now + 1200)), allowed).expectExact()
		expect(replaced.all(buttons)).toHaveLength(0)
	})
	it("ignores an earlier approval even after a second press on the same ring", () => {
		const { active, key, popup } = group()
		const pending = active.fire(action("Accept"), "press", {}).expectExact()
		const allowed = M.VerifiedFallback({ key, request: 1, allowed: true })
		const revoked = pending.subscription(popup, M.SystemFallback({ key, allowed: false }))
		revoked.subscription(popup, allowed).expectExact()
		const declined = revoked
			.subscription(popup, M.SystemFallback({ key, allowed: true }))
			.fire(action("Decline"), "press", {})
			.subscription("verify:2", allowed)
			.expectExact()
			.subscription("verify:2", M.VerifiedFallback({ key, request: 2, allowed: true }))
			.expectExact()
		expect(declined.all(buttons)).toHaveLength(0)
	})
})
