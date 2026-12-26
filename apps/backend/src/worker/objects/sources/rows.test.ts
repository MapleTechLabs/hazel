/** Loading rows by key: `layerMemory` refuses a statement whose text holds an id. */
import { Database, SQLite, schema } from "@hazel/db"
import { layerMemory } from "@hazel/db/node"
import type { ChannelId, OrganizationId, UserId } from "@hazel/schema"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { syncTable } from "./rows"

it("loads the rows of composite keys, with the keys bound", () =>
	Effect.runPromise(
		Effect.gen(function* () {
			const db = yield* Database.Database
			const [userId, otherId] = [crypto.randomUUID(), crypto.randomUUID()] as [UserId, UserId]
			const [first, second, third] = Array.from(
				{ length: 3 },
				() => crypto.randomUUID() as ChannelId,
			) as [ChannelId, ChannelId, ChannelId]
			const row = (channelId: ChannelId, reader: UserId) => ({
				channelId,
				userId: reader,
				organizationId: crypto.randomUUID() as OrganizationId,
				lastReadAt: new Date(),
			})
			yield* db.run(
				SQLite.insertInto(schema.channelReadStateTable).values([
					row(first, userId),
					row(second, userId),
					row(third, userId),
					row(first, otherId),
				]),
			)
			const table = syncTable<UserId>({
				table: schema.channelReadStateTable,
				key: ["channelId", "userId"],
				visible: (reader, $) => [$.userId!.eq(reader)],
			})
			const keys = [`${first}:${userId}`, `${second}:${userId}`, `${first}:${otherId}`]
			const loaded = yield* table.load(userId, keys)
			expect(loaded.map((found) => found.key).sort()).toEqual(keys.slice(0, 2).sort())
			expect(yield* table.load(userId, [`${second}:${otherId}`])).toEqual([])
			expect(yield* table.load(userId, "all")).toHaveLength(3)
		}).pipe(Effect.provide(layerMemory)),
	))
