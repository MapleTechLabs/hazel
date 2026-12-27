/** The connection the wizard waits for, over a real (local) collection and the real live query. */
import { ClientData, liveQueryStream } from "@hazel/client-data"
import { OrganizationId } from "@hazel/schema"
import { createCollection, localOnlyCollectionOptions } from "@tanstack/db"
import { Effect, Fiber, Stream } from "effect"
import { expect, it } from "vitest"
import { type ChatMigrationMessage, connectionChanges } from "./ChatMigration"

const organizationId = OrganizationId.make("00000002-0000-4000-8000-000000000001")

const slack = {
	id: "slack",
	organizationId,
	provider: "slack",
	level: "organization",
	userId: null,
	status: "active",
	deletedAt: null as Date | null,
	updatedAt: 1,
}

it.each([
	["connected for the first time", []],
	["connected again", [slack]],
])("says when Slack is %s, not how it was before", async (_, before) => {
	const connections = createCollection(
		localOnlyCollectionOptions({ getKey: (row: typeof slack) => row.id, initialData: before }),
	)
	// SAFETY: the stream reads only this collection and the live query.
	const data = {
		collections: { integrationConnectionCollection: connections },
		liveQueryStream,
	} as never
	const said: Array<ChatMigrationMessage> = []
	await Effect.runPromise(
		Effect.gen(function* () {
			const fiber = yield* Effect.forkChild(
				Stream.runForEach(connectionChanges(organizationId, "slack"), (message) =>
					Effect.sync(() => said.push(message)),
				),
			)
			yield* Effect.sleep("30 millis")
			// Another provider's connection is not the one it waits for.
			connections.insert({ ...slack, id: "linear", provider: "linear" })
			yield* Effect.sleep("30 millis")
			expect(said).toEqual([])
			if (before.length === 0) connections.insert(slack)
			else
				connections.update("slack", (row) => {
					row.updatedAt = 2
				})
			yield* Effect.sleep("30 millis")
			expect(said).toEqual([
				{ _tag: "ChangedConnection", organizationId, provider: "slack", isActive: true },
			])
			yield* Fiber.interrupt(fiber)
		}).pipe(Effect.provideService(ClientData, data)),
	)
})
