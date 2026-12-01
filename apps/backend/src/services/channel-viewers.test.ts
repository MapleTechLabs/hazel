/**
 * `ChannelViewers.require` for a reader the channel does not know yet: the org answers a grant
 * (a new channel, a member who just joined) before `channel.grantViewers` lands, so the reader
 * waits for it (`ViewerGrantWaitMs`) instead of being refused, and is refused when none comes.
 */
import { describe, expect, it } from "@effect/vitest"
import { layerMemory } from "@hazel/db/node"
import type { ChannelId, UserId } from "@hazel/schema"
import { Effect, Fiber, Layer, Result } from "effect"
import { SqlClient } from "effect/sql/SqlClient"
import { CurrentObject } from "../lib/current-object.ts"
import { makeActor, runWithActorEither, TEST_ORG_ID } from "../policies/policy-test-helpers.ts"
import { ChannelViewers, ViewerGrantWaitMs } from "./channel-viewers.ts"

const CHANNEL_ID = "00000000-0000-4000-8000-000000000951" as ChannelId
const READER = "00000000-0000-4000-8000-000000000952" as UserId

const layer = (waitMs: number) =>
	Layer.mergeAll(
		ChannelViewers.layer,
		Layer.succeed(CurrentObject, { kind: "channel", id: CHANNEL_ID }),
		Layer.succeed(ViewerGrantWaitMs, waitMs),
	).pipe(Layer.provideMerge(layerMemory))

const grant = Effect.gen(function* () {
	const sql = yield* SqlClient
	yield* sql`INSERT INTO channel_viewers (userId, organizationId, role)
		VALUES (${READER}, ${TEST_ORG_ID}, 'member')`
})

const require = ChannelViewers.use((viewers) => viewers.require(CHANNEL_ID, "messages:write"))

describe("ChannelViewers.require, for a reader whose grant is on its way", () => {
	it("admits the reader once the grant lands within the wait", async () => {
		const startedAt = Date.now()
		const result = await runWithActorEither(
			Effect.gen(function* () {
				const waiting = yield* Effect.forkChild(require)
				yield* Effect.sleep(150)
				yield* grant
				return yield* Fiber.join(waiting)
			}),
			layer(2_000),
			makeActor({ id: READER }),
		)
		expect(Result.isSuccess(result)).toBe(true)
		// Admitted as the grant landed, not at the end of the wait.
		expect(Date.now() - startedAt).toBeLessThan(1_000)
	})

	it("refuses the reader when no grant comes within the wait", async () => {
		const startedAt = Date.now()
		const result = await runWithActorEither(require, layer(1_500), makeActor({ id: READER }))
		expect(Result.isFailure(result)).toBe(true)
		expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1_500)
	})

	it("refuses at once with no wait", async () => {
		const startedAt = Date.now()
		const result = await runWithActorEither(require, layer(0), makeActor({ id: READER }))
		expect(Result.isFailure(result)).toBe(true)
		// Well under a wait (the layer's setup is in this time too).
		expect(Date.now() - startedAt).toBeLessThan(1_000)
	})
})
