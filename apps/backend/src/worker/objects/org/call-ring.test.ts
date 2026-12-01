import { DM_CALL_RING_MS } from "@hazel/domain/rpc"
import type { UserId } from "@hazel/schema"
import { describe, expect, it } from "vitest"
import { callRingEndOf } from "./call-ring"

const [ada, abe, amy] = ["ada", "abe", "amy"] as Array<UserId>
const at = (userId: UserId, joinedAt: number) => ({ userId: userId!, joinedAt })

describe("when a DM call's ring stops", () => {
	it("ends for everyone when the last participant leaves, but those who were in the call", () => {
		expect(callRingEndOf([at(ada!, 1_000)], [], 2_000)).toEqual({
			_tag: "Ended",
			callerId: ada,
			startedAt: 1_000,
			inCall: [ada],
		})
		// The caller is the first to have joined, whatever the order.
		expect(callRingEndOf([at(abe!, 1_500), at(ada!, 1_000)], [], 2_000)).toMatchObject({
			_tag: "Ended",
			callerId: ada,
			startedAt: 1_000,
		})
	})

	it("is answered by members who newly appear, never the caller", () => {
		expect(callRingEndOf([at(ada!, 1_000)], [at(ada!, 1_000), at(abe!, 1_500)], 2_000)).toEqual({
			_tag: "Answered",
			callerId: ada,
			startedAt: 1_000,
			answerers: [abe],
		})
		// Someone already in it, or the caller rejoining on another device, answers nothing.
		expect(
			callRingEndOf([at(ada!, 1_000), at(abe!, 1_500)], [at(ada!, 1_000), at(abe!, 1_500)], 2_000),
		).toEqual({ _tag: "None" })
		expect(
			callRingEndOf([at(abe!, 1_500), at(ada!, 1_000)], [at(abe!, 1_500), at(amy!, 1_800)], 2_000),
		).toMatchObject({ _tag: "Answered", answerers: [amy] })
	})

	it("stops nothing when the call starts or once it no longer rings", () => {
		expect(callRingEndOf([], [at(ada!, 1_000)], 1_000)).toEqual({ _tag: "None" })
		expect(callRingEndOf([at(ada!, 1_000)], [], 1_000 + DM_CALL_RING_MS)).toEqual({ _tag: "None" })
		expect(
			callRingEndOf([at(ada!, 1_000)], [at(ada!, 1_000), at(abe!, 9_000)], 1_000 + DM_CALL_RING_MS),
		).toEqual({
			_tag: "None",
		})
	})
})
