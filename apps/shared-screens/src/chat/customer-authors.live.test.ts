/**
 * Whose messages a linked channel tags, over real (local) collections and the real live query:
 * `customerAuthorsStream` follows the channel's link, or its parent's for a thread.
 */
import { ClientData, liveQueryStream } from "@hazel/client-data"
import type { AuthorSide, AuthorSideReason } from "@hazel/domain/customers"
import { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { createCollection, localOnlyCollectionOptions } from "@tanstack/db"
import { Effect, Fiber, Stream } from "effect"
import { describe, expect, it } from "vitest"
import { customerAuthorsStream } from "./live"
import type { MessageListMessage } from "./messages"

const organizationId = OrganizationId.make("00000002-0000-4000-8000-000000000001")
const otherOrganizationId = OrganizationId.make("00000002-0000-4000-8000-000000000002")
const channelId = ChannelId.make("00000005-0000-4000-8000-000000000001")
const threadId = ChannelId.make("00000005-0000-4000-8000-000000000002")
const grace = UserId.make("00000001-0000-4000-8000-000000000002")

interface ChannelRow {
	readonly id: ChannelId
	readonly organizationId: OrganizationId
	readonly parentChannelId: ChannelId | null
}
interface AuthorRow {
	readonly organizationId: OrganizationId
	readonly userId: UserId
	readonly side: AuthorSide
	readonly reason: AuthorSideReason
	readonly override: null
}

const until = (check: () => boolean) =>
	Effect.gen(function* () {
		for (let tries = 0; tries < 200 && !check(); tries++) yield* Effect.sleep("5 millis")
		expect(check()).toBe(true)
	})

describe("customerAuthorsStream", () => {
	it.each([
		["a channel", channelId],
		["a thread of the channel", threadId],
	])("gives the org's authors to %s only while the channel is linked", async (_, listed) => {
		const channels = createCollection(localOnlyCollectionOptions<ChannelRow>({ getKey: (row) => row.id }))
		const links = createCollection(
			localOnlyCollectionOptions<{ readonly channelId: ChannelId }>({ getKey: (row) => row.channelId }),
		)
		const authors = createCollection(
			localOnlyCollectionOptions<AuthorRow>({
				getKey: (row) => `${row.organizationId}:${row.userId}`,
			}),
		)
		// SAFETY: the stream reads only these collections and the live query.
		const data = {
			collections: {
				channelCollection: channels,
				channelCustomerCollection: links,
				customerChatAuthorCollection: authors,
			},
			liveQueryStream,
		} as never
		const said: Array<MessageListMessage> = []
		const last = () => {
			const message = said.at(-1)
			return message?._tag === "UpdatedCustomerAuthors" ? message.authors : undefined
		}
		await Effect.runPromise(
			Effect.gen(function* () {
				const fiber = yield* Effect.forkChild(
					Stream.runForEach(customerAuthorsStream(listed), (message) =>
						Effect.sync(() => said.push(message)),
					),
				)
				const author = {
					userId: grace,
					side: "customer",
					reason: "connect_guest",
					override: null,
				} as const
				authors.insert([
					{ ...author, organizationId },
					{ ...author, organizationId: otherOrganizationId },
				])
				channels.insert([
					{ id: channelId, organizationId, parentChannelId: null },
					{ id: threadId, organizationId, parentChannelId: channelId },
				])
				yield* until(() => last() === null)
				links.insert({ channelId })
				yield* until(() => last() !== null)
				expect(last()).toEqual([author])
				links.delete(channelId)
				yield* until(() => last() === null)
				yield* Fiber.interrupt(fiber)
			}).pipe(Effect.provideService(ClientData, data)),
		)
	})
})
