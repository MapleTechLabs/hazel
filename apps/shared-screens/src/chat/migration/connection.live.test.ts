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

/** Waits for what the live query answers; a check that stays false is the assertion after it to report. */
const until = (check: () => boolean) =>
	Effect.gen(function* () {
		for (let i = 0; i < 200 && !check(); i++) yield* Effect.sleep("10 millis")
	})

/** What the wizard hears about Slack, with `before` already there, while `during` runs. */
const hears = (
	before: ReadonlyArray<typeof slack>,
	during: (
		connections: ReturnType<typeof makeConnections>,
		said: ReadonlyArray<ChatMigrationMessage>,
	) => Effect.Effect<void>,
) => {
	const connections = makeConnections(before)
	// SAFETY: the stream reads only this collection and the live query.
	const data = {
		collections: { integrationConnectionCollection: connections },
		liveQueryStream,
	} as never
	const said: Array<ChatMigrationMessage> = []
	return Effect.runPromise(
		Effect.gen(function* () {
			const fiber = yield* Effect.forkChild(
				Stream.runForEach(connectionChanges(organizationId, "slack"), (message) =>
					Effect.sync(() => said.push(message)),
				),
			)
			yield* until(() => said.length >= 1)
			yield* during(connections, said)
			yield* Fiber.interrupt(fiber)
		}).pipe(Effect.provideService(ClientData, data)),
	)
}

const makeConnections = (initialData: ReadonlyArray<typeof slack>) =>
	createCollection(
		localOnlyCollectionOptions({
			getKey: (row: typeof slack) => row.id,
			initialData: [...initialData],
		}),
	)

const slackIs = (isActive: boolean) => ({
	_tag: "ChangedConnection",
	organizationId,
	provider: "slack",
	isActive,
})

it("says when Slack connects, and nothing of another provider", () =>
	hears([], (connections, said) =>
		Effect.gen(function* () {
			expect(said).toEqual([slackIs(false)])
			connections.insert({ ...slack, id: "linear", provider: "linear" })
			// Nothing is said: there is no answer to wait for.
			yield* Effect.sleep("30 millis")
			expect(said).toEqual([slackIs(false)])
			connections.insert(slack)
			yield* until(() => said.length >= 2)
			expect(said).toEqual([slackIs(false), slackIs(true)])
		}),
	))

it("says that Slack is connected already, and when it connects again", () =>
	hears([slack], (connections, said) =>
		Effect.gen(function* () {
			expect(said).toEqual([slackIs(true)])
			connections.update("slack", (row) => {
				row.updatedAt = 2
			})
			yield* until(() => said.length >= 2)
			expect(said).toEqual([slackIs(true), slackIs(true)])
		}),
	))
