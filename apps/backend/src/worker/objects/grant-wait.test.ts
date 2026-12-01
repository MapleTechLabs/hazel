/**
 * A reader who reaches a `ChannelObject` before its grant (`channel.grantViewers`, which the org
 * delivers after answering) waits for it instead of being refused (`ViewerGrantWaitMs`), and the
 * wait happens before the handler's transaction, which the grant itself needs.
 */
import { CurrentUser, UnauthorizedError } from "@hazel/domain"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Cause, Effect, Exit, Fiber, Option, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { decodeExit, encodePayload, rpcFor } from "../../rpc/dispatch"
import { channelTarget } from "./kinds"
import { encodeInvokePrincipal } from "./principal"
import { makeTestObjectsWith, type TestObject } from "./testing"

const uuid = () => crypto.randomUUID()

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

const userOf = (id: UserId) =>
	new CurrentUser.Schema({
		id,
		role: "member",
		email: `${id}@example.com`,
		isOnboarded: true,
		timezone: null,
		settings: null,
	})

/** `message.create` in the channel as `author`, through the object's `invoke`. */
const send = (object: TestObject, channelId: ChannelId, author: UserId) =>
	Effect.gen(function* () {
		const rpc = yield* rpcFor("message.create")
		const response = yield* object.invoke({
			objectId: channelId,
			tag: "message.create",
			payload: yield* encodePayload(rpc, {
				channelId,
				content: "first!",
				embeds: null,
				replyToMessageId: null,
				threadChannelId: null,
				authorId: author,
				deletedAt: null,
			}),
			principal: yield* encodeInvokePrincipal({ user: userOf(author), botScopes: null }),
		})
		return yield* decodeExit(rpc, structuredClone(response).exit)
	})

const grant = (object: TestObject, channelId: ChannelId, orgId: OrganizationId, userId: UserId) =>
	object.applyEffect({
		objectId: channelId,
		kind: "channel.grantViewers",
		payload: {
			organizationId: orgId,
			conversationId: null,
			viewers: [{ userId, organizationId: orgId, role: "member" }],
			bots: [],
			version: Date.now(),
		},
		key: `grant:${channelId}:${userId}`,
		sender: { kind: "org", id: orgId },
	})

const unauthorized = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) &&
	Option.match(Cause.findErrorOption(exit.cause), {
		onNone: () => false,
		onSome: (error) => error instanceof UnauthorizedError,
	})

describe("a reader whose grant is on its way", () => {
	it("is served once the grant lands, not refused", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjectsWith({ viewerGrantWaitMs: 3_000 })
				const channelId = uuid() as ChannelId
				const orgId = uuid() as OrganizationId
				const author = uuid() as UserId
				const channel = yield* objects.get(channelTarget(channelId))

				const startedAt = Date.now()
				const sending = yield* Effect.forkChild(send(channel, channelId, author))
				yield* Effect.sleep(150)
				expect((yield* grant(channel, channelId, orgId, author))._tag).toBe("Applied")
				const exit = yield* Fiber.join(sending)

				if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause))
				// Served as the grant landed, not at the end of the wait.
				expect(Date.now() - startedAt).toBeLessThan(2_000)
			}),
		))

	it("is refused after the wait when no grant comes", () =>
		run(
			Effect.gen(function* () {
				const objects = yield* makeTestObjectsWith({ viewerGrantWaitMs: 300 })
				const channelId = uuid() as ChannelId
				const orgId = uuid() as OrganizationId
				const [viewer, outsider] = [uuid(), uuid()] as Array<UserId>
				const channel = yield* objects.get(channelTarget(channelId))
				yield* grant(channel, channelId, orgId, viewer!)

				const startedAt = Date.now()
				const exit = yield* send(channel, channelId, outsider!)
				expect(unauthorized(exit)).toBe(true)
				expect(Date.now() - startedAt).toBeGreaterThanOrEqual(300)
			}),
		))
})
