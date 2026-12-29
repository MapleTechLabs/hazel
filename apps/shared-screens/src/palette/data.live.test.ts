/** Local search over real (local) collections and the real live query. */
import { ClientData, liveQueryStream } from "@hazel/client-data"
import { ChannelId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { createCollection, localOnlyCollectionOptions } from "@tanstack/db"
import { Effect, Fiber, Stream } from "effect"
import { describe, expect, it } from "vitest"
import { localResultsStream } from "./data"
import type { SearchResult } from "./model"

const organizationId = OrganizationId.make("00000002-0000-4000-8000-000000000001")
const channelId = ChannelId.make("00000005-0000-4000-8000-000000000001")
const ada = UserId.make("00000001-0000-4000-8000-000000000001")
const bea = UserId.make("00000001-0000-4000-8000-000000000002")

const byId = <Row extends { readonly id: string }>() =>
	createCollection(localOnlyCollectionOptions<Row>({ getKey: (row) => row.id }))

const until = (check: () => boolean) =>
	Effect.gen(function* () {
		for (let tries = 0; tries < 200 && !check(); tries++) yield* Effect.sleep("5 millis")
		expect(check()).toBe(true)
	})

describe("localResultsStream", () => {
	it("names who a message mentions, and follows a new name", async () => {
		const users = byId<{ readonly id: UserId; firstName: string; readonly lastName: string }>()
		const channels = byId<{
			readonly id: ChannelId
			readonly organizationId: OrganizationId
			name: string
		}>()
		const members = byId<{
			readonly id: string
			readonly channelId: ChannelId
			readonly userId: UserId
		}>()
		const messages = byId<{
			readonly id: MessageId
			readonly channelId: ChannelId
			readonly authorId: UserId
			readonly content: string
			readonly createdAt: Date
		}>()
		const attachments = byId<{
			readonly id: string
			readonly messageId: MessageId
			readonly fileName: string
			readonly status: string
		}>()
		// SAFETY: the stream reads only these collections, the open channels and the live query.
		const data = {
			collections: {
				userCollection: users,
				channelCollection: channels,
				channelMemberCollection: members,
				messageCollection: messages,
				attachmentCollection: attachments,
			},
			openChannelIds: () => new Set([channelId]),
			liveQueryStream,
		} as never
		let shown: ReadonlyArray<SearchResult> = []
		await Effect.runPromise(
			Effect.gen(function* () {
				users.insert([
					{ id: ada, firstName: "Ada", lastName: "Lovelace" },
					{ id: bea, firstName: "Bea", lastName: "Arthur" },
				])
				channels.insert({ id: channelId, organizationId, name: "general" })
				members.insert({ id: "member", channelId, userId: ada })
				messages.insert({
					id: MessageId.make("00000006-0000-4000-8000-000000000001"),
					channelId,
					authorId: ada,
					content: `Ask @[userId:${bea}] about the release`,
					createdAt: new Date(0),
				})
				const fiber = yield* Effect.forkChild(
					Stream.runForEach(localResultsStream(organizationId, ada, "release", []), (results) =>
						Effect.sync(() => void (shown = results)),
					),
				)
				yield* until(() => shown[0]?.content === "Ask @Bea Arthur about the release")
				users.update(bea, (user) => void (user.firstName = "Beatrice"))
				yield* until(() => shown[0]?.content === "Ask @Beatrice Arthur about the release")
				yield* Fiber.interrupt(fiber)
			}).pipe(Effect.provideService(ClientData, data)),
		)
	})
})
